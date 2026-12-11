import type { SupabaseClient } from '@supabase/supabase-js'
import { sha256 } from '../ingest/run'
import { EMBED_BATCH_SIZE, EMBEDDING_MODEL, embed, toPgVector } from './voyage'

// Item and topic embedding jobs (recommendations-plan.md §5.1, §3.2).
// Shared by /api/cron/embed-content and scripts/backfill-embeddings.ts.

export interface EmbedRunResult {
  model: string
  itemsEmbedded: number
  topicsEmbedded: number
  tokens: number
  remaining: boolean // true if the time budget ran out with items still pending
  error?: string
}

interface PendingItem {
  id: string
  item_type: string
  title: string
  summary: string | null
  content_hash: string
}

// §5.1: "{item_type}: {title}\n\n{summary}"
export function itemEmbeddingText(item: Pick<PendingItem, 'item_type' | 'title' | 'summary'>): string {
  return item.summary ? `${item.item_type}: ${item.title}\n\n${item.summary}` : `${item.item_type}: ${item.title}`
}

// One-line descriptions give the short topic names enough context to match typed
// phrases (§3.2). Text from the Government Expert brief (2026-12 §4.2): concrete subjects,
// residents' words, no stance. Keyed by the slugs that survive migration 031; editing a
// name or description changes the hash, so the next embed run re-embeds that topic.
// Topics missing here embed from their name alone.
const TOPIC_DESCRIPTIONS: Record<string, string> = {
  housing:
    'Rent, rent stabilization, tenants and landlords, evictions, housing court, affordable housing lotteries, NYCHA public housing, repairs, heat and hot water, lead paint, basement apartments, co-ops and condos, homelessness and housing vouchers',
  'land-use-zoning':
    'Rezonings, zoning changes, ULURP land use reviews, new developments, special permits, landmarks and historic districts, city-owned land, community board reviews',
  transportation:
    'Subways, buses, bus lanes, the MTA, bike lanes, e-bikes and scooters, street safety, traffic, parking, ferries, taxis and for-hire vehicles, congestion pricing, sidewalks and accessibility of stations',
  'public-safety':
    'Police (NYPD), fire department (FDNY), EMS and 911, emergency management, gun violence, traffic enforcement, building and fire safety, battery fires',
  'criminal-justice':
    'Jails and Rikers Island, courts, bail, prosecutors, probation and parole, reentry after incarceration, police oversight and misconduct complaints (CCRB)',
  education: 'Public schools, class size, school buses, special education, school safety, school food, CUNY colleges, libraries, adult education',
  health:
    'Hospitals, public health, mental health, substance use and overdose, health insurance and Medicaid, asthma and air-related illness, reproductive health, disability health services',
  environment:
    'Climate change, building emissions (Local Law 97), clean energy, air quality, flooding and stormwater, heat waves, noise, water quality, toxic sites, waterfront resiliency',
  sanitation: 'Trash pickup, recycling, composting, street cleaning, litter, rats and pest control, illegal dumping, snow removal',
  'parks-recreation': 'Parks, playgrounds, pools, beaches, dog runs, street trees, recreation centers, community gardens, park maintenance',
  immigration:
    'Immigrant services, asylum seekers and migrant shelters, city cooperation with federal immigration enforcement, legal help for immigrants, language access, IDNYC',
  'small-business':
    'Small businesses, storefronts, commercial rent, street vendors, sidewalk cafés, licenses and permits, fines on businesses, smoke shops and cannabis stores',
  'labor-workers-rights':
    'Wages, minimum pay, paid sick leave, delivery and gig workers, unions, city workers, workplace safety, job training',
  'budget-finance':
    "The city budget, property taxes, fees and fines, city spending and contracts, budget cuts and funding for programs, tax breaks, the comptroller's audits",
  'economic-development': 'Jobs, business growth, tourism, the waterfront and industrial areas, large development projects, nightlife economy',
  'civil-rights-equity':
    'Discrimination, equal treatment, human rights law, disability access, LGBTQ rights, religious freedom, height and weight discrimination, fair hiring',
  technology:
    'Data privacy, surveillance technology, facial recognition, artificial intelligence and automated decisions, broadband internet access, city websites and apps, 311',
  seniors: 'Older adults, senior centers, home care, retirement, Social Security and Medicare, aging in place, elder abuse',
  'youth-families': "Child care, after-school programs, summer youth jobs, foster care, children's services, parents and families",
  'social-services':
    "Cash assistance, SNAP and food pantries, benefits access, veterans' services, domestic violence services, shelters and social safety net programs",
  'cultural-affairs': 'Museums, the arts, libraries as cultural spaces, cultural institutions, festivals, music and nightlife culture, public art',
  'government-operations':
    'Elections and voting, ranked choice voting, campaign finance, ethics, city agencies and how they run, Council rules, appointments, transparency',
  'consumer-protection':
    'Consumer fees, junk fees, price gouging, delivery apps, tenant screening and credit, scams, debt collection, product safety',
  animals: 'Pets, animal shelters, animal welfare, carriage horses, wildlife, dog licensing, animal cruelty',
  'street-names-honors': 'Street co-namings, honorary days, recognition and commemorative resolutions',
}

export function topicEmbeddingText(topic: { name: string; slug: string }): string {
  const description = TOPIC_DESCRIPTIONS[topic.slug]
  return description ? `${topic.name}: ${description}` : topic.name
}

// Rows per upsert. Each write also updates the HNSW index, and the API role has an
// 8 s statement timeout: a full 128-row batch timed out on the free-plan database.
export const EMBED_WRITE_CHUNK = 32
const WRITE_ATTEMPTS = 3

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

// Upserts embedding rows in small chunks; a chunk that hits the statement timeout
// (a busy or cold database) is retried after a pause. Other errors throw at once.
export async function writeEmbeddings<T extends { content_item_id: string }>(
  supabase: SupabaseClient,
  rows: T[],
  options: { sleep?: (ms: number) => Promise<void> } = {}
): Promise<void> {
  const sleep = options.sleep ?? defaultSleep
  for (let start = 0; start < rows.length; start += EMBED_WRITE_CHUNK) {
    const chunk = rows.slice(start, start + EMBED_WRITE_CHUNK)
    for (let attempt = 1; ; attempt++) {
      const { error } = await supabase.from('content_embeddings').upsert(chunk, { onConflict: 'content_item_id,model' })
      if (!error) break
      if (attempt >= WRITE_ATTEMPTS || !/statement timeout/i.test(error.message)) {
        throw new Error(`Embedding upsert failed: ${error.message}`)
      }
      await sleep(2000 * attempt)
    }
  }
}

// Embeds pending items in batches until none are left or the budget runs out.
// On a Voyage or DB error it stops; unembedded rows are picked up next run.
export async function embedPendingContent(
  supabase: SupabaseClient,
  options: { timeBudgetMs?: number; onBatch?: (embedded: number) => void } = {}
): Promise<Omit<EmbedRunResult, 'topicsEmbedded'>> {
  const deadline = Date.now() + (options.timeBudgetMs ?? Infinity)
  const result: Omit<EmbedRunResult, 'topicsEmbedded'> = {
    model: EMBEDDING_MODEL,
    itemsEmbedded: 0,
    tokens: 0,
    remaining: false,
  }

  try {
    while (true) {
      if (Date.now() >= deadline) {
        result.remaining = true
        break
      }

      const { data, error } = await supabase.rpc('content_items_to_embed', {
        p_model: EMBEDDING_MODEL,
        p_limit: EMBED_BATCH_SIZE,
      })
      if (error) throw new Error(`Pending item lookup failed: ${error.message}`)
      const pending = (data ?? []) as PendingItem[]
      if (pending.length === 0) break

      const { embeddings, tokens } = await embed(pending.map(itemEmbeddingText), 'document')
      result.tokens += tokens

      await writeEmbeddings(
        supabase,
        pending.map((item, i) => ({
          content_item_id: item.id,
          model: EMBEDDING_MODEL,
          embedding: toPgVector(embeddings[i]),
          content_hash: item.content_hash,
          embedded_at: new Date().toISOString(),
        }))
      )

      result.itemsEmbedded += pending.length
      options.onBatch?.(result.itemsEmbedded)
      if (pending.length < EMBED_BATCH_SIZE) break
    }
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error)
  }

  return result
}

// Topics with no vector for the model, or whose name/description changed
export async function embedPendingTopics(supabase: SupabaseClient): Promise<{ embedded: number; tokens: number }> {
  const [{ data: topics, error }, { data: existing, error: existingError }] = await Promise.all([
    supabase.from('topics').select('id, name, slug'),
    supabase.from('topic_embeddings').select('topic_id, content_hash').eq('model', EMBEDDING_MODEL),
  ])
  if (error) throw new Error(`Topic lookup failed: ${error.message}`)
  if (existingError) throw new Error(`Topic embedding lookup failed: ${existingError.message}`)

  const hashByTopic = new Map((existing ?? []).map((e) => [e.topic_id, e.content_hash]))
  const pending = (topics ?? [])
    .map((t) => ({ ...t, text: topicEmbeddingText(t) }))
    .map((t) => ({ ...t, hash: sha256(t.text) }))
    .filter((t) => hashByTopic.get(t.id) !== t.hash)
  if (pending.length === 0) return { embedded: 0, tokens: 0 }

  const { embeddings, tokens } = await embed(pending.map((t) => t.text), 'document')
  const { error: writeError } = await supabase.from('topic_embeddings').upsert(
    pending.map((t, i) => ({
      topic_id: t.id,
      model: EMBEDDING_MODEL,
      embedding: toPgVector(embeddings[i]),
      content_hash: t.hash,
      embedded_at: new Date().toISOString(),
    })),
    { onConflict: 'topic_id,model' }
  )
  if (writeError) throw new Error(`Topic embedding upsert failed: ${writeError.message}`)

  return { embedded: pending.length, tokens }
}

export async function embedAll(
  supabase: SupabaseClient,
  options: { timeBudgetMs?: number; onBatch?: (embedded: number) => void } = {}
): Promise<EmbedRunResult> {
  let topicsEmbedded = 0
  let topicTokens = 0
  let topicError: string | undefined
  try {
    const topics = await embedPendingTopics(supabase)
    topicsEmbedded = topics.embedded
    topicTokens = topics.tokens
  } catch (error) {
    topicError = error instanceof Error ? error.message : String(error)
  }

  const items = await embedPendingContent(supabase, options)
  const error = [topicError, items.error].filter(Boolean).join('; ') || undefined
  return { ...items, topicsEmbedded, tokens: items.tokens + topicTokens, error }
}
