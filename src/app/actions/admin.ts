'use server'

import Anthropic from '@anthropic-ai/sdk'
import { createServerSupabaseClient, createServiceClient } from '@/lib/supabase/server'
import { summarizeLegislation } from '@/lib/ai/summarize'
import { syncSponsorships, syncCouncilMembers, syncCommitteeMemberships, syncHistories, syncEvents, fullSync } from '@/lib/legistar/sync'
import { legistar } from '@/lib/legistar/client'
import { scrapeAndSyncDistrictData } from '@/lib/council/scrape-districts'
import { syncCommunityBoardsFromOpenData } from '@/lib/council/sync-community-boards'
import { syncCommunityDistricts } from '@/lib/geo/community-districts'
import { syncUlurpProposals } from '@/lib/ulurp/sync'
import { geocodeUlurpProposalsBatch } from '@/lib/ulurp/geocode'
import { syncDotCapitalProjects } from '@/lib/dot-projects/sync'
import { generateProposalSummary } from '@/lib/ai/summarize-proposal'

// Predefined topics for NYC Council legislation
// Final topic list (migration 031, Government Expert brief 2026-12 §4). Keep in sync with
// 031 so "seed topics" never re-creates the merged duplicates. The hidden
// "Street Names & Honors" topic is created by 031 only; it isn't offered as a chip.
const PREDEFINED_TOPICS = [
  { name: 'Animals', slug: 'animals' },
  { name: 'Arts & Culture', slug: 'cultural-affairs' },
  { name: 'Budget & Taxes', slug: 'budget-finance' },
  { name: 'Civil Rights', slug: 'civil-rights-equity' },
  { name: 'Climate & Environment', slug: 'environment' },
  { name: 'Consumer Protection', slug: 'consumer-protection' },
  { name: 'Criminal Justice', slug: 'criminal-justice' },
  { name: 'Economic Development', slug: 'economic-development' },
  { name: 'Education', slug: 'education' },
  { name: 'Government & Elections', slug: 'government-operations' },
  { name: 'Health', slug: 'health' },
  { name: 'Housing', slug: 'housing' },
  { name: 'Immigration', slug: 'immigration' },
  { name: 'Labor & Workers', slug: 'labor-workers-rights' },
  { name: 'Land Use & Zoning', slug: 'land-use-zoning' },
  { name: 'Parks & Recreation', slug: 'parks-recreation' },
  { name: 'Public Safety', slug: 'public-safety' },
  { name: 'Sanitation', slug: 'sanitation' },
  { name: 'Seniors', slug: 'seniors' },
  { name: 'Small Business', slug: 'small-business' },
  { name: 'Social Services', slug: 'social-services' },
  { name: 'Technology & Privacy', slug: 'technology' },
  { name: 'Transportation', slug: 'transportation' },
  { name: 'Youth & Families', slug: 'youth-families' },
]

async function assertAdmin() {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Not authenticated')

  const { data: profile } = await supabase
    .from('user_profiles')
    .select('is_admin')
    .eq('id', user.id)
    .single()

  if (!profile?.is_admin) throw new Error('Not authorized')
}

/**
 * Syncs one batch of sponsorships from Legistar (30 bills at a time).
 */
export async function runSyncSponsorships(
  offset = 0
): Promise<{ synced: number; offset: number; total: number; done: boolean; apiFailed: number; unmatched: number; sponsorsFound: number; skipped: number; error?: string }> {
  try {
    await assertAdmin()
  } catch (e) {
    return { synced: 0, offset, total: 0, done: true, apiFailed: 0, unmatched: 0, sponsorsFound: 0, skipped: 0, error: String(e) }
  }

  try {
    const result = await syncSponsorships(offset)
    return result
  } catch (e) {
    return { synced: 0, offset, total: 0, done: true, apiFailed: 0, unmatched: 0, sponsorsFound: 0, skipped: 0, error: String(e) }
  }
}

/**
 * Seeds the predefined topics into the topics table.
 * Safe to run multiple times — uses upsert on slug.
 */
export async function seedTopics(): Promise<{ seeded: number; error?: string }> {
  try {
    await assertAdmin()
  } catch (e) {
    return { seeded: 0, error: String(e) }
  }

  const supabase = createServiceClient()

  // Get the NYC Council legislature ID
  const { data: legislature } = await supabase
    .from('legislatures')
    .select('id')
    .eq('slug', 'nyc-council')
    .single()

  if (!legislature) return { seeded: 0, error: 'NYC Council legislature not found' }

  const rows = PREDEFINED_TOPICS.map((t) => ({
    legislature_id: legislature.id,
    name: t.name,
    slug: t.slug,
  }))

  // Fetch existing slugs to avoid duplicates
  const { data: existing } = await supabase
    .from('topics')
    .select('slug')

  const existingSlugs = new Set((existing ?? []).map((t) => t.slug))
  const newRows = rows.filter((r) => !existingSlugs.has(r.slug))

  if (newRows.length === 0) return { seeded: 0 }

  const { error } = await supabase
    .from('topics')
    .insert(newRows)

  if (error) return { seeded: 0, error: error.message }

  return { seeded: rows.length }
}

/**
 * Generates AI summaries + assigns topics for a batch of 10 legislation items
 * that don't have a summary yet.
 */
export async function generateSummariesBatch(): Promise<{
  processed: number
  failed: number
  remaining: number
  error?: string
}> {
  try {
    await assertAdmin()
  } catch (e) {
    return { processed: 0, failed: 0, remaining: 0, error: String(e) }
  }

  const supabase = createServiceClient()

  // Fetch available topics
  const { data: topicsData } = await supabase
    .from('topics')
    .select('id, name, slug')
    .order('name')

  const topics = topicsData ?? []
  const topicsBySlug = new Map(topics.map((t) => [t.slug, t.id]))

  // Fetch batch without summary
  const { data: batch, error } = await supabase
    .from('legislation')
    .select('id, title, official_summary')
    .is('ai_summary', null)
    .not('type', 'is', null)
    .order('intro_date', { ascending: false })
    .limit(25)

  if (error) return { processed: 0, failed: 0, remaining: 0, error: error.message }
  if (!batch || batch.length === 0) return { processed: 0, failed: 0, remaining: 0 }

  let processed = 0
  let failed = 0
  let firstError: string | undefined

  const topicsList = topics.map((t) => ({ name: t.name, slug: t.slug }))

  // Process in small concurrent chunks to avoid rate-limit storms
  const CONCURRENCY = 5
  const results = []
  for (let i = 0; i < batch.length; i += CONCURRENCY) {
    const chunk = batch.slice(i, i + CONCURRENCY)
    const chunkResults = await Promise.all(
      chunk.map((item) =>
        summarizeLegislation(item.title, null, topicsList, item.official_summary)
          .then((res) => ({ item, ...res }))
      )
    )
    results.push(...chunkResults)
  }

  for (const { item, summary, shortSummary, topicSlugs, error } of results) {
    if (error && !firstError) firstError = error
    if (summary) {
      await supabase
        .from('legislation')
        .update({ ai_summary: summary, short_summary: shortSummary ?? null })
        .eq('id', item.id)

      if (topicSlugs.length > 0) {
        const topicRows = topicSlugs
          .map((slug) => topicsBySlug.get(slug))
          .filter((topicId): topicId is string => !!topicId)
          .map((topicId) => ({ legislation_id: item.id, topic_id: topicId }))

        if (topicRows.length > 0) {
          await supabase
            .from('legislation_topics')
            .insert(topicRows)
        }
      }

      processed++
    } else {
      // Leave ai_summary as NULL (not '') so it stays eligible for retry
      console.warn(`[generateSummariesBatch] Failed to summarize ${item.id}: ${error}`)
      failed++
    }
  }

  const { count: remaining } = await supabase
    .from('legislation')
    .select('*', { count: 'exact', head: true })
    .is('ai_summary', null)
    .not('type', 'is', null)

  return { processed, failed, remaining: remaining ?? 0, ...(firstError ? { error: firstError } : {}) }
}

/**
 * Syncs council members from Legistar into the legislators table.
 */
export async function runSyncCouncilMembers(): Promise<{
  synced: number
  error?: string
}> {
  try {
    await assertAdmin()
  } catch (e) {
    return { synced: 0, error: String(e) }
  }
  try {
    const synced = await syncCouncilMembers()
    return { synced }
  } catch (e) {
    return { synced: 0, error: String(e) }
  }
}

/**
 * Syncs committee memberships for all active legislators.
 */
export async function runSyncCommitteeMemberships(): Promise<{
  processed: number
  membershipsFound: number
  committeesCreated: number
  error?: string
}> {
  try {
    await assertAdmin()
  } catch (e) {
    return { processed: 0, membershipsFound: 0, committeesCreated: 0, error: String(e) }
  }
  try {
    const result = await syncCommitteeMemberships()
    return result
  } catch (e) {
    return { processed: 0, membershipsFound: 0, committeesCreated: 0, error: String(e) }
  }
}

/**
 * Scrapes neighborhood and community board data from council.nyc.gov for all 51 districts.
 */
export async function runScrapeDistrictData(): Promise<{
  processed: number
  failed: number
  errors: string[]
  error?: string
}> {
  try {
    await assertAdmin()
  } catch (e) {
    return { processed: 0, failed: 0, errors: [], error: String(e) }
  }
  try {
    return await scrapeAndSyncDistrictData()
  } catch (e) {
    return { processed: 0, failed: 0, errors: [], error: String(e) }
  }
}

/**
 * Syncs community board assignments for all 51 council districts from NYC Open Data GeoJSON.
 */
export async function runSyncCommunityBoards(): Promise<{
  councilDistrictsMapped: number
  communityBoardsMatched: number
  errors: string[]
  error?: string
}> {
  try {
    await assertAdmin()
  } catch (e) {
    return { councilDistrictsMapped: 0, communityBoardsMatched: 0, errors: [], error: String(e) }
  }
  try {
    return await syncCommunityBoardsFromOpenData()
  } catch (e) {
    return { councilDistrictsMapped: 0, communityBoardsMatched: 0, errors: [], error: String(e) }
  }
}

/**
 * Generates short summaries (5–10 words) for 25 legislation items at a time.
 */
export async function generateShortSummaries(): Promise<{
  processed: number
  total: number
  done: boolean
  error?: string
}> {
  try {
    await assertAdmin()
  } catch (e) {
    return { processed: 0, total: 0, done: true, error: String(e) }
  }

  const supabase = createServiceClient()

  const { data: batch, error } = await supabase
    .from('legislation')
    .select('id, title, ai_summary')
    .is('short_summary', null)
    .limit(25)

  if (error) return { processed: 0, total: 0, done: true, error: error.message }
  if (!batch || batch.length === 0) return { processed: 0, total: 0, done: true }

  const { count: totalRemaining } = await supabase
    .from('legislation')
    .select('*', { count: 'exact', head: true })
    .is('short_summary', null)

  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
  let processed = 0

  await Promise.all(
    batch.map(async (item) => {
      try {
        const content = item.ai_summary?.trim() || item.title
        const message = await anthropic.messages.create({
          model: 'claude-haiku-4-5-20251001',
          max_tokens: 64,
          messages: [
            {
              role: 'user',
              content: `Summarize this legislation in 5-10 words using plain language. Return only the summary, no punctuation at the end: ${content}`,
            },
          ],
        })
        const text = message.content[0].type === 'text' ? message.content[0].text.trim() : null
        if (text) {
          await supabase.from('legislation').update({ short_summary: text }).eq('id', item.id)
          processed++
        }
      } catch {
        // skip failed items
      }
    })
  )

  const remaining = (totalRemaining ?? 0) - processed
  return { processed, total: totalRemaining ?? 0, done: remaining <= 0 }
}

/**
 * Runs the full legislation sync from Legistar (council members, bills, sponsorships, stats).
 * Replaces the browser-side CronJobCard fetch so no NEXT_PUBLIC secret is needed.
 */
export async function runSyncLegislation(): Promise<{
  legislators?: number
  legislation?: number
  sponsorships?: number
  stats?: number
  error?: string
}> {
  try {
    await assertAdmin()
  } catch (e) {
    return { error: String(e) }
  }
  try {
    const results = await fullSync()
    return results
  } catch (e) {
    return { error: String(e) }
  }
}

/**
 * Refreshes legislation stats (trending scores, engagement counts).
 * Replaces the browser-side CronJobCard fetch so no NEXT_PUBLIC secret is needed.
 */
export async function runSyncHistories(
  offset = 0,
  skipExisting = false
): Promise<{ synced: number; skipped: number; offset: number; total: number; done: boolean; apiFailed: number; error?: string }> {
  try {
    await assertAdmin()
  } catch (e) {
    return { synced: 0, skipped: 0, offset, total: 0, done: true, apiFailed: 0, error: String(e) }
  }
  try {
    return await syncHistories(offset, 5, skipExisting)
  } catch (e) {
    return { synced: 0, skipped: 0, offset, total: 0, done: true, apiFailed: 0, error: String(e) }
  }
}

export async function debugSponsorSync(
  fileNumber: string
): Promise<{ legistarNames: string[]; matchedNames: string[]; unmatchedNames: string[]; dbLegislators: string[]; dbSponsorRows: string[]; introDate: string | null; error?: string }> {
  try {
    await assertAdmin()
  } catch (e) {
    return { legistarNames: [], matchedNames: [], unmatchedNames: [], dbLegislators: [], dbSponsorRows: [], introDate: null, error: String(e) }
  }

  const supabase = createServiceClient()

  const { data: bill } = await supabase
    .from('legislation')
    .select('id, legistar_url, file_number, intro_date')
    .ilike('file_number', fileNumber.trim())
    .maybeSingle()

  if (!bill) return { legistarNames: [], matchedNames: [], unmatchedNames: [], dbLegislators: [], dbSponsorRows: [], introDate: null, error: `Bill "${fileNumber}" not found in DB` }
  if (!bill.legistar_url) return { legistarNames: [], matchedNames: [], unmatchedNames: [], dbLegislators: [], dbSponsorRows: [], introDate: null, error: 'Bill has no legistar_url' }
  if (!bill.intro_date) return { legistarNames: [], matchedNames: [], unmatchedNames: [], dbLegislators: [], dbSponsorRows: [], introDate: null, error: `Bill has no intro_date — it is excluded from sponsorship sync batches. Run "Sync Legislation" first to populate intro_date.` }

  const idMatch = bill.legistar_url.match(/[?&]id=(\d+)/i)
  const matterId = idMatch?.[1]
  if (!matterId) return { legistarNames: [], matchedNames: [], unmatchedNames: [], dbLegislators: [], dbSponsorRows: [], introDate: bill.intro_date, error: `Could not parse matterId from URL: ${bill.legistar_url}` }

  const sponsors = await legistar.getMatterSponsors(Number(matterId))
  const legistarNames = sponsors.map((s) => `${s.MatterSponsorName} (seq=${s.MatterSponsorSequence})`)

  const { data: legislators } = await supabase.from('legislators').select('full_name, slug')
  const nameSet = new Set((legislators ?? []).map((l) => l.full_name.toLowerCase().trim()))
  const slugSet = new Set((legislators ?? []).map((l) => l.slug))

  const matchedNames: string[] = []
  const unmatchedNames: string[] = []

  for (const s of sponsors) {
    const nameMatch = nameSet.has(s.MatterSponsorName.toLowerCase().trim())
    const slugFromName = s.MatterSponsorName.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
    const slugMatch = slugSet.has(slugFromName)
    if (nameMatch || slugMatch) {
      matchedNames.push(s.MatterSponsorName)
    } else {
      unmatchedNames.push(s.MatterSponsorName)
    }
  }

  const { data: existingRows } = await supabase
    .from('sponsorships')
    .select('is_primary, legislator_id, legislators(full_name)')
    .eq('legislation_id', bill.id)

  const dbSponsorRows = (existingRows ?? []).map((r) => {
    const name = Array.isArray(r.legislators) ? r.legislators[0]?.full_name : (r.legislators as { full_name: string } | null)?.full_name
    return `${name ?? 'unknown'} (primary=${r.is_primary})`
  })

  const dbLegislators = (legislators ?? []).map((l) => l.full_name)

  return { legistarNames, matchedNames, unmatchedNames, dbLegislators, dbSponsorRows, introDate: bill.intro_date }
}

export async function forceSyncSingleBill(
  fileNumber: string
): Promise<{ inserted: number; unmatched: string[]; log: string[]; error?: string }> {
  try { await assertAdmin() } catch (e) { return { inserted: 0, unmatched: [], log: [], error: String(e) } }

  const supabase = createServiceClient()
  const log: string[] = []

  const { data: bill } = await supabase
    .from('legislation')
    .select('id, legistar_url, file_number')
    .ilike('file_number', fileNumber.trim())
    .maybeSingle()

  if (!bill) return { inserted: 0, unmatched: [], log, error: `Bill "${fileNumber}" not found` }
  if (!bill.legistar_url) return { inserted: 0, unmatched: [], log, error: 'Bill has no legistar_url' }

  const idMatch = bill.legistar_url.match(/[?&]id=(\d+)/i)
  const matterId = idMatch?.[1]
  if (!matterId) return { inserted: 0, unmatched: [], log, error: `Could not parse matterId from: ${bill.legistar_url}` }

  log.push(`Fetching sponsors for matterId=${matterId}…`)
  const sponsors = await legistar.getMatterSponsors(Number(matterId))
  log.push(`Legistar returned ${sponsors.length} sponsor(s)`)

  const { data: legislators } = await supabase.from('legislators').select('id, full_name, slug, legistar_id')
  const legislatorByLegistarId = new Map((legislators ?? []).filter(l => l.legistar_id != null).map((l) => [l.legistar_id as number, l.id]))
  const legislatorBySlug = new Map((legislators ?? []).map((l) => [l.slug, l.id]))
  const legislatorByName = new Map((legislators ?? []).map((l) => [l.full_name.toLowerCase().trim(), l.id]))

  function toSlug(text: string) {
    return text.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '').replace(/-+/g, '-').replace(/^-|-$/g, '')
  }
  function findLeg(name: string, legistarPersonId?: number) {
    if (legistarPersonId != null) {
      const byId = legislatorByLegistarId.get(legistarPersonId)
      if (byId) return byId
    }
    return legislatorBySlug.get(toSlug(name)) ?? legislatorByName.get(name.toLowerCase().trim())
  }

  const minSeq = sponsors.length > 0 ? Math.min(...sponsors.map(s => s.MatterSponsorSequence)) : 0
  const rows: { legislation_id: string; legislator_id: string; is_primary: boolean }[] = []
  const unmatched: string[] = []

  for (const s of sponsors) {
    const legId = findLeg(s.MatterSponsorName, s.MatterSponsorNameId)
    if (legId) {
      rows.push({ legislation_id: bill.id, legislator_id: legId, is_primary: s.MatterSponsorSequence === minSeq })
      log.push(`✓ matched: ${s.MatterSponsorName} (legistarId=${s.MatterSponsorNameId})`)
    } else {
      unmatched.push(s.MatterSponsorName)
      log.push(`✗ no match: ${s.MatterSponsorName} (legistarId=${s.MatterSponsorNameId})`)
    }
  }

  // Deduplicate — Legistar sometimes returns each sponsor twice
  const seen = new Set<string>()
  const uniqueRows = rows.filter((r) => {
    const key = `${r.legislation_id}:${r.legislator_id}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })

  log.push(`Deleting existing sponsorships for ${bill.file_number}…`)
  await supabase.from('sponsorships').delete().eq('legislation_id', bill.id)

  log.push(`Inserting ${uniqueRows.length} unique sponsorship row(s)…`)
  if (uniqueRows.length > 0) {
    const { error } = await supabase.from('sponsorships').insert(uniqueRows)
    if (error) return { inserted: 0, unmatched, log, error: `Insert failed: ${error.message}` }
    log.push(`Inserted ${uniqueRows.length} sponsorship row(s)`)
  } else {
    log.push('No rows to insert')
  }

  return { inserted: uniqueRows.length, unmatched, log }
}

export async function forceSyncSingleBillHistory(
  fileNumber: string
): Promise<{ inserted: number; log: string[]; error?: string }> {
  try { await assertAdmin() } catch (e) { return { inserted: 0, log: [], error: String(e) } }

  const supabase = createServiceClient()
  const log: string[] = []

  const { data: bill } = await supabase
    .from('legislation')
    .select('id, legistar_url, file_number')
    .ilike('file_number', fileNumber.trim())
    .maybeSingle()

  if (!bill) return { inserted: 0, log, error: `Bill "${fileNumber}" not found in DB` }
  if (!bill.legistar_url) return { inserted: 0, log, error: 'Bill has no legistar_url — run legislation sync first' }

  const idMatch = bill.legistar_url.match(/[?&]id=(\d+)/i)
  const matterId = idMatch?.[1]
  if (!matterId) return { inserted: 0, log, error: `Could not parse matterId from: ${bill.legistar_url}` }

  log.push(`Fetching history for ${bill.file_number} (matterId=${matterId})…`)

  const { data: existing } = await supabase
    .from('legislation_history')
    .select('id', { count: 'exact' })
    .eq('legislation_id', bill.id)
  log.push(`Current DB rows: ${existing?.length ?? 0}`)

  const histories = await legistar.getMatterHistories(Number(matterId))
  log.push(`Legistar returned ${histories.length} history entry(s)`)

  if (histories.length === 0) {
    return { inserted: 0, log, error: 'Legistar returned no history for this bill' }
  }

  const rows = histories.map((h) => ({
    legislation_id: bill.id,
    action_date: h.MatterHistoryActionDate?.startsWith('0001') ? null : h.MatterHistoryActionDate?.split('T')[0] ?? null,
    action_text: h.MatterHistoryActionName || null,
    action_body_name: h.MatterHistoryActionBodyName || null,
    sequence: h.MatterHistorySequence ?? null,
    passed_flag: h.MatterHistoryPassedFlag === 1 ? true : h.MatterHistoryPassedFlag === 0 ? false : null,
  }))

  log.push(`Deleting existing rows…`)
  await supabase.from('legislation_history').delete().eq('legislation_id', bill.id)

  log.push(`Inserting ${rows.length} row(s) via RPC…`)
  const { error } = await supabase.rpc('insert_legislation_history', { rows })
  if (error) return { inserted: 0, log, error: `RPC insert failed: ${error.message}` }

  log.push(`✓ Inserted ${rows.length} row(s)`)
  return { inserted: rows.length, log }
}

export async function runSyncEvents(): Promise<{ synced: number; eventsFetched: number; apiFailed: number; error?: string }> {
  try {
    await assertAdmin()
  } catch (e) {
    return { synced: 0, eventsFetched: 0, apiFailed: 0, error: String(e) }
  }
  try {
    return await syncEvents()
  } catch (e) {
    return { synced: 0, eventsFetched: 0, apiFailed: 0, error: String(e) }
  }
}

export async function runRefreshStats(): Promise<{
  refreshed_at?: string
  error?: string
}> {
  try {
    await assertAdmin()
  } catch (e) {
    return { error: String(e) }
  }
  try {
    const supabase = createServiceClient()
    const { error } = await supabase.rpc('refresh_legislation_stats')
    if (error) return { error: error.message }
    return { refreshed_at: new Date().toISOString() }
  } catch (e) {
    return { error: String(e) }
  }
}

// ── Neighborhood map (V2 Phase 1) ────────────────────────────────────────────

/**
 * Seeds/refreshes community district boundary geometry from the NYC
 * Community Districts ArcGIS FeatureServer. One-off — run once, or again
 * only if boundaries change.
 */
export async function runSyncCommunityDistricts(): Promise<{
  synced: number
  skipped: number
  errors: string[]
  error?: string
}> {
  try {
    await assertAdmin()
  } catch (e) {
    return { synced: 0, skipped: 0, errors: [], error: String(e) }
  }
  try {
    return await syncCommunityDistricts()
  } catch (e) {
    return { synced: 0, skipped: 0, errors: [], error: String(e) }
  }
}

/**
 * Pulls ULURP housing/rezoning proposals from NYC Open Data (ZAP) and
 * upserts them into local_proposals. Requires community_districts to be
 * seeded first.
 */
export async function runSyncUlurp(): Promise<{
  fetched: number
  synced: number
  skippedNoDistrict: number
  errors: string[]
  error?: string
}> {
  try {
    await assertAdmin()
  } catch (e) {
    return { fetched: 0, synced: 0, skippedNoDistrict: 0, errors: [], error: String(e) }
  }
  try {
    return await syncUlurpProposals()
  } catch (e) {
    return { fetched: 0, synced: 0, skippedNoDistrict: 0, errors: [], error: String(e) }
  }
}

/**
 * Pulls DOT/capital-construction street projects from NYC Open Data and
 * upserts them into local_proposals. Requires community_districts to be
 * seeded first.
 */
export async function runSyncDotProjects(): Promise<{
  fetched: number
  synced: number
  skippedNoGeometry: number
  errors: string[]
  error?: string
}> {
  try {
    await assertAdmin()
  } catch (e) {
    return { fetched: 0, synced: 0, skippedNoGeometry: 0, errors: [], error: String(e) }
  }
  try {
    return await syncDotCapitalProjects()
  } catch (e) {
    return { fetched: 0, synced: 0, skippedNoGeometry: 0, errors: [], error: String(e) }
  }
}

/**
 * Upgrades up to 25 ULURP proposals from their district-centroid fallback
 * point to a real location — primarily via the ZAP-BBL→PLUTO join, falling
 * back to Claude address extraction + NYC GeoSearch when no BBL matches.
 */
export async function runGeocodeUlurpBatch(): Promise<{
  processed: number
  geocodedViaBbl: number
  geocodedViaAddress: number
  noMatchFound: number
  remaining: number
  error?: string
}> {
  try {
    await assertAdmin()
  } catch (e) {
    return { processed: 0, geocodedViaBbl: 0, geocodedViaAddress: 0, noMatchFound: 0, remaining: 0, error: String(e) }
  }
  try {
    return await geocodeUlurpProposalsBatch()
  } catch (e) {
    return { processed: 0, geocodedViaBbl: 0, geocodedViaAddress: 0, noMatchFound: 0, remaining: 0, error: String(e) }
  }
}

/**
 * Generates AI summaries for local_proposals that don't have one yet,
 * 25 at a time — mirrors generateSummariesBatch() for legislation.
 */
export async function generateProposalSummariesBatch(): Promise<{
  processed: number
  failed: number
  remaining: number
  error?: string
}> {
  try {
    await assertAdmin()
  } catch (e) {
    return { processed: 0, failed: 0, remaining: 0, error: String(e) }
  }

  const supabase = createServiceClient()

  const { data: batch, error } = await supabase
    .from('local_proposals')
    .select('id, title, description, proposal_family')
    .is('ai_summary', null)
    .order('last_action_date', { ascending: false })
    .limit(25)

  if (error) return { processed: 0, failed: 0, remaining: 0, error: error.message }
  if (!batch || batch.length === 0) return { processed: 0, failed: 0, remaining: 0 }

  let processed = 0
  let failed = 0
  let firstError: string | undefined

  const CONCURRENCY = 5
  const results = []
  for (let i = 0; i < batch.length; i += CONCURRENCY) {
    const chunk = batch.slice(i, i + CONCURRENCY)
    const chunkResults = await Promise.all(
      chunk.map((item) =>
        generateProposalSummary(item.title, item.description, item.proposal_family as 'ulurp' | 'dot')
          .then((res) => ({ item, ...res }))
      )
    )
    results.push(...chunkResults)
  }

  for (const { item, summary, error: summarizeError } of results) {
    if (summarizeError && !firstError) firstError = summarizeError
    if (summary) {
      await supabase.from('local_proposals').update({ ai_summary: summary }).eq('id', item.id)
      processed++
    } else {
      failed++
    }
  }

  const { count: remaining } = await supabase
    .from('local_proposals')
    .select('*', { count: 'exact', head: true })
    .is('ai_summary', null)

  return { processed, failed, remaining: remaining ?? 0, ...(firstError ? { error: firstError } : {}) }
}

export async function runRefreshProposalStats(): Promise<{
  refreshed_at?: string
  error?: string
}> {
  try {
    await assertAdmin()
  } catch (e) {
    return { error: String(e) }
  }
  try {
    const supabase = createServiceClient()
    const { error } = await supabase.rpc('refresh_proposal_stats')
    if (error) return { error: error.message }
    return { refreshed_at: new Date().toISOString() }
  } catch (e) {
    return { error: String(e) }
  }
}
