import type { SupabaseClient } from '@supabase/supabase-js'
import { ApiClient, BudgetExhausted } from '../http'
import { NYC_DISTRICTS, type RosterMember } from '../representatives/roster'
import roster from '../representatives/ny-roster.json'
import type { NormalizedItem, PersonRole, SourceAdapter, Stage } from '../types'

// U.S. Congress (sprint 2026-12 A3; gov-expert-brief §1.5–§1.7). Congress.gov API v3.
// Ships disabled (decision M3); reads CONGRESS_API_KEY.
//
// Admission (brief §1.7) — a measure is ingested if ANY holds:
//   F1 sponsored by a NYC member: the 2 U.S. Senators or a Representative of a
//      district touching NYC (NY-3, NY-5 … NY-16); all 8 types
//   F2 an HR/S/HJRES/SJRES that passed a chamber, became law or was vetoed
//   F3 its title or CRS summary mentions NYC (MTA, Port Authority, 9/11 health and compensation programs, Gateway…)
// Cosponsorships alone never admit a bill. Companion bills are NOT merged.
//
// Cost: lists are free-ish (250 per page); each admitted bill costs 2–4 requests
// (detail, actions, cosponsors, summaries). 5,000 requests/hour per key. Daily
// cron = updates since the watermark, capped; first load = scripts/backfill-legislature.ts.

export const CONGRESS_SOURCE = 'us-congress'
const BASE_URL = 'https://api.congress.gov/v3'
const PAGE = 250

// ---------------------------------------------------------------------------
// API shapes (Documentation/BillEndpoint.md, openapi.json; fields we read)
// ---------------------------------------------------------------------------

export type BillType = 'HR' | 'S' | 'HJRES' | 'SJRES' | 'HCONRES' | 'SCONRES' | 'HRES' | 'SRES'

export interface CongressListBill {
  congress: number
  type: string
  number: string
  title?: string
  originChamber?: string
  latestAction?: { actionDate?: string; text?: string }
  updateDate?: string
  updateDateIncludingText?: string
}

export interface CongressBillDetail extends CongressListBill {
  introducedDate?: string
  legislationUrl?: string
  sponsors?: { bioguideId?: string; fullName?: string; state?: string; district?: number | null; party?: string }[]
  cosponsors?: { count?: number }
  actions?: { count?: number }
  summaries?: { count?: number }
  laws?: { type?: string; number?: string }[]
  policyArea?: { name?: string } | null
}

export interface CongressAction {
  actionDate?: string
  actionTime?: string
  text?: string
  type?: string
  actionCode?: string
  sourceSystem?: { code?: number; name?: string }
}

export interface CongressCosponsor {
  bioguideId?: string
  fullName?: string
  state?: string
  district?: number | null
}

// What the adapter emits per bill
export interface CongressBundle {
  bill: CongressBillDetail
  actions: CongressAction[]
  cosponsors: CongressCosponsor[]
  summary: string | null // latest CRS summary, HTML stripped
}

// ---------------------------------------------------------------------------
// Congresses
// ---------------------------------------------------------------------------

// The 119th runs 2025-01-03 to 2027-01-03 (noon); a new Congress every odd year
export function congressOf(date: Date): number {
  const year = date.getUTCFullYear()
  const startedThisYear = year % 2 === 1 && date.toISOString().slice(5, 10) >= '01-03'
  const firstYear = year % 2 === 1 ? (startedThisYear ? year : year - 2) : year - 1
  return (firstYear - 1789) / 2 + 1
}

export const congressEndDate = (congress: number) => `${1789 + congress * 2}-01-03`
export const congressEnded = (congress: number, now: Date) => now.toISOString().slice(0, 10) >= congressEndDate(congress)

// ---------------------------------------------------------------------------
// Admission (brief §1.7)
// ---------------------------------------------------------------------------

const members = (roster as { members: RosterMember[] }).members
// NYC members' bioguide IDs from the A1 roster: both Senators + NYC-touching House seats
export const NYC_MEMBER_IDS = new Set(
  members
    .filter((m) => m.bioguideId && (m.body === 'us-senate' || (m.body === 'us-house' && NYC_DISTRICTS['us-house'].includes(m.district!))))
    .map((m) => m.bioguideId!)
)

const NYC_TERMS = [
  /\bNew York City\b/i,
  /\bNYC\b/,
  /\bMetropolitan Transportation Authority\b/i,
  /\bPort Authority of New York and New Jersey\b/i,
  /\bWorld Trade Center\b/i,
  // Not the bare date (review B4): "Post-9/11 GI Bill", AUMF and homeland-security bills mention it
  /\bWorld Trade Center Health Program\b/i,
  /\bSeptember 11th Victim Compensation Fund\b/i,
  /\b9\/11 (responders?|survivors?|first responders?|Victim Compensation Fund)\b/i,
  /\bGateway (Program|Project|tunnel)\b/i,
  /\bHudson River tunnel/i,
  /\bGovernors Island\b/i,
  /\bStatue of Liberty\b/i,
  /\bEllis Island\b/i,
  /\bStonewall (National Monument|Inn)\b/i, // not "Stonewall Jackson" base renamings
  /\bBrooklyn Navy Yard\b/i,
  /\bRikers\b/i,
]
export const mentionsNyc = (...texts: (string | null | undefined)[]) => texts.some((t) => !!t && NYC_TERMS.some((p) => p.test(t)))

const LAWMAKING: BillType[] = ['HR', 'S', 'HJRES', 'SJRES']

// Cheap pre-filter on a list row (no sponsor there): might this bill have
// passed a chamber? Once an HR bill is in the Senate ("Read twice and referred",
// "Received in the Senate") it passed the House, and vice versa.
export function mayHaveAdvanced(b: Pick<CongressListBill, 'type' | 'latestAction'>): boolean {
  const type = b.type.toUpperCase()
  if (!LAWMAKING.includes(type as BillType)) return false
  const text = b.latestAction?.text ?? ''
  if (/\b(Passed|Agreed to|Became (Public|Private) Law|Vetoed|Presented to President|Signed by President|Resolving differences|Cleared for White House|Message on (Senate|House) action|Held at the desk)\b/i.test(text)) return true
  if (type.startsWith('H') && /\b(Read twice|Received in the Senate|Placed on Senate Legislative Calendar)\b/i.test(text)) return true
  if (type.startsWith('S') && /\b(Received in the House|Referred to the House Committee|Referred to the Committee on .* \(House\))/i.test(text)) return true
  return false
}

// ---------------------------------------------------------------------------
// Stage from the full actions list (brief §1.5): the furthest step reached
// ---------------------------------------------------------------------------

export interface FederalStage {
  stage: Stage
  chambersPassed: ('house' | 'senate')[]
  atExecutive: boolean
  deadReason?: string
  sentToStates?: boolean
  law?: string
}

const RANK: Record<Stage, number> = {
  dead: -1,
  introduced: 0,
  in_committee: 1,
  hearing_scheduled: 2,
  passed_committee: 3,
  passed_chamber: 4,
  vetoed: 5,
  enacted: 6,
}

function actionChamber(a: CongressAction): 'house' | 'senate' | null {
  const text = a.text ?? ''
  const m = text.match(/\b(?:in|by) (?:the )?(House|Senate)\b/i)
  if (m) return m[1].toLowerCase() as 'house' | 'senate'
  const source = a.sourceSystem?.name ?? ''
  if (/^Senate/i.test(source)) return 'senate'
  if (/^House/i.test(source)) return 'house'
  return null
}

export function federalStage(bill: Pick<CongressBillDetail, 'type' | 'title' | 'laws' | 'congress'>, actions: CongressAction[], now: Date): FederalStage {
  const type = bill.type.toUpperCase() as BillType
  const result: FederalStage = { stage: 'introduced', chambersPassed: [], atExecutive: false }
  const raise = (s: Stage) => {
    if (RANK[s] > RANK[result.stage]) result.stage = s
  }
  let failed = false

  const ordered = [...actions].sort((a, b) => `${a.actionDate}${a.actionTime ?? ''}`.localeCompare(`${b.actionDate}${b.actionTime ?? ''}`))
  for (const a of ordered) {
    const text = a.text ?? ''
    const kind = a.type ?? ''
    if (kind === 'BecameLaw' || /Became (Public|Private) Law/i.test(text)) {
      raise('enacted')
      const law = text.match(/(Public|Private) Law No:?\s*([\d-]+)/i)
      if (law) result.law = `${law[1]} Law ${law[2]}`
      continue
    }
    if (kind === 'Veto' || /\b(Pocket )?Vetoed by President\b/i.test(text)) {
      if (/Vetoed/i.test(text)) raise('vetoed')
      continue
    }
    if (kind === 'President' || /Presented to President/i.test(text)) {
      if (/Presented to President/i.test(text)) result.atExecutive = true
      raise('passed_chamber')
      continue
    }
    if (/\b(Failed of passage|not agreed to|Failed to pass)\b/i.test(text) && kind === 'Floor') {
      failed = true
      continue
    }
    const passed =
      /\b(Passed|Agreed to) (in )?(the )?(House|Senate)\b/i.test(text) ||
      /\bpassed\/agreed to in (House|Senate)\b/i.test(text) ||
      /\bOn (passage|agreeing to the resolution)\b.*\b(Passed|Agreed to)\b/i.test(text) ||
      /\bResolution agreed to\b/i.test(text) ||
      /\bPassed Senate\b/i.test(text)
    if ((kind === 'Floor' || kind === '') && passed) {
      const chamber = actionChamber(a)
      if (chamber && !result.chambersPassed.includes(chamber)) result.chambersPassed.push(chamber)
      raise('passed_chamber')
      continue
    }
    if (kind === 'ResolvingDifferences') {
      raise('passed_chamber')
      continue
    }
    if ((kind === 'Committee' && /\b(Ordered to be Reported|Reported by|Reported to|Reported \(Amended\)|Reported with)\b/i.test(text)) || (kind === 'Calendars' && /Placed on/i.test(text))) {
      raise('passed_committee')
      continue
    }
    if (kind === 'IntroReferral' || kind === 'Committee' || /\bReferred to\b/i.test(text)) {
      if (/Referred|Committee|Subcommittee|Hearings/i.test(text) || kind === 'Committee') raise('in_committee')
    }
  }
  result.chambersPassed.sort()
  if (bill.laws?.length) {
    raise('enacted')
    result.law ??= `${bill.laws[0].type ?? 'Public Law'} ${bill.laws[0].number}`
  }

  // Resolutions: simple ones are done once their own chamber agrees; concurrent
  // ones once both do. Joint resolutions amending the Constitution go to the states.
  if (result.stage !== 'enacted' && result.stage !== 'vetoed') {
    if ((type === 'HRES' || type === 'SRES') && result.chambersPassed.length >= 1) result.stage = 'enacted'
    if ((type === 'HCONRES' || type === 'SCONRES') && result.chambersPassed.length === 2) result.stage = 'enacted'
    if ((type === 'HJRES' || type === 'SJRES') && /proposing an amendment to the Constitution/i.test(bill.title ?? '') && result.chambersPassed.length === 2) {
      result.sentToStates = true
    }
  }
  if (failed && RANK[result.stage] < RANK.passed_chamber) {
    result.stage = 'dead'
    result.deadReason = 'did_not_pass'
  }
  if (congressEnded(bill.congress, now) && result.stage !== 'enacted' && result.stage !== 'vetoed' && !result.sentToStates) {
    result.stage = 'dead'
    result.deadReason = 'congress_ended'
  }
  return result
}

// ---------------------------------------------------------------------------
// Normalization
// ---------------------------------------------------------------------------

const URL_TYPE: Record<BillType, string> = {
  HR: 'house-bill',
  S: 'senate-bill',
  HJRES: 'house-joint-resolution',
  SJRES: 'senate-joint-resolution',
  HCONRES: 'house-concurrent-resolution',
  SCONRES: 'senate-concurrent-resolution',
  HRES: 'house-resolution',
  SRES: 'senate-resolution',
}
const DISPLAY_TYPE: Record<BillType, string> = {
  HR: 'H.R.',
  S: 'S.',
  HJRES: 'H.J.Res.',
  SJRES: 'S.J.Res.',
  HCONRES: 'H.Con.Res.',
  SCONRES: 'S.Con.Res.',
  HRES: 'H.Res.',
  SRES: 'S.Res.',
}

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`
export const billPageUrl = (congress: number, type: BillType, number: string) =>
  `https://www.congress.gov/bill/${ordinal(congress)}-congress/${URL_TYPE[type]}/${number}`

export const congressBillKey = (b: { congress: number; type: string; number: string }) => `${b.congress}:${b.type.toUpperCase()}${b.number}`

export function stripHtml(html: string | null | undefined): string | null {
  if (!html) return null
  const text = html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim()
  return text || null
}

export function admittedBy(b: CongressBundle): string[] {
  const reasons: string[] = []
  const type = b.bill.type.toUpperCase() as BillType
  if (b.bill.sponsors?.some((s) => s.bioguideId && NYC_MEMBER_IDS.has(s.bioguideId))) reasons.push('nyc_member')
  if (LAWMAKING.includes(type)) {
    const s = federalStage(b.bill, b.actions, new Date(0)) // admission ignores the end-of-Congress rule
    if (s.chambersPassed.length || s.stage === 'enacted' || s.stage === 'vetoed' || s.atExecutive) reasons.push('advanced')
  }
  if (mentionsNyc(b.bill.title, b.summary)) reasons.push('mentions_nyc')
  return reasons
}

export function toContentItem(b: CongressBundle, now: Date = new Date()): NormalizedItem | null {
  const bill = b.bill
  const type = bill.type?.toUpperCase() as BillType
  if (!URL_TYPE[type] || !bill.number || !bill.title?.trim()) return null
  const reasons = admittedBy(b)
  if (!reasons.length) return null

  const s = federalStage(bill, b.actions, now)
  const dates = [bill.latestAction?.actionDate, ...b.actions.map((a) => a.actionDate), bill.introducedDate]
    .filter((d): d is string => !!d && /^\d{4}-\d{2}-\d{2}/.test(d))
    .map((d) => d.slice(0, 10))
    .sort()
  const lastActivity = dates.pop()
  if (!lastActivity) return null

  // People and places: New York members only (others can't resolve to a legislator)
  const people = new Map<string, PersonRole>()
  const places: NormalizedItem['places'] = []
  for (const sp of bill.sponsors ?? []) {
    if (!sp.bioguideId || sp.state !== 'NY') continue
    people.set(sp.bioguideId, 'primary_sponsor')
    if (sp.district) places.push({ type: 'congressional', id: String(sp.district) })
    else places.push({ type: 'state', id: 'NY' }) // a Senator: statewide
  }
  for (const c of b.cosponsors) {
    if (c.bioguideId && c.state === 'NY' && !people.has(c.bioguideId)) people.set(c.bioguideId, 'sponsor')
  }

  const lawmaking = LAWMAKING.includes(type)
  return {
    externalId: congressBillKey({ congress: bill.congress, type, number: bill.number }),
    itemType: lawmaking ? 'bill' : 'resolution',
    title: bill.title.trim(),
    summary: b.summary,
    url: billPageUrl(bill.congress, type, bill.number),
    jurisdictionLevel: 'federal',
    legislatureSlug: type.startsWith('H') ? 'us-house' : 'us-senate',
    stage: s.stage,
    statusRaw: bill.latestAction?.text?.slice(0, 500),
    introducedAt: bill.introducedDate?.slice(0, 10),
    lastActivityAt: lastActivity,
    isDead: s.stage === 'dead',
    places,
    people: [...people].map(([legislatorExternalId, role]) => ({ legislatorExternalId, role })),
    metadata: {
      congress: bill.congress,
      bill_type: type,
      number: bill.number,
      display_number: `${DISPLAY_TYPE[type]} ${bill.number}`,
      admitted_by: reasons,
      chambers_passed: s.chambersPassed,
      at_executive: s.atExecutive,
      ...(s.law ? { law: s.law } : {}),
      ...(s.deadReason ? { dead_reason: s.deadReason } : {}),
      ...(s.sentToStates ? { sent_to_states: true } : {}),
      ...(bill.policyArea?.name ? { policy_area: bill.policyArea.name } : {}),
      ...(bill.cosponsors?.count ? { cosponsor_count: bill.cosponsors.count } : {}),
    },
  }
}

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

export interface CongressAdapterOptions {
  mode?: 'updates' | 'full'
  congresses?: number[] // default: the current one
  apiKey?: string // default: CONGRESS_API_KEY
  maxRequests?: number // per run: updates 400, full unlimited
  minIntervalMs?: number // full mode default 750 (stays under 5,000/h)
  deadline?: number
  fetchImpl?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  now?: Date
}

type Why = 'list' | 'nyc_member' | 'summary' | 'known'
interface Candidate {
  key: string
  congress: number
  type: BillType
  number: string
  updateDate: string
  why: Set<Why>
  summary?: string | null
}

const isoUtc = (d: Date) => `${d.toISOString().slice(0, 19)}Z`

export function createUsCongressAdapter(supabase: SupabaseClient | null, opts: CongressAdapterOptions = {}): SourceAdapter<CongressBundle> {
  const now = opts.now ?? new Date()
  const mode = opts.mode ?? 'updates'
  const congresses = opts.congresses ?? [congressOf(now)]
  const key = opts.apiKey ?? process.env.CONGRESS_API_KEY
  let watermark: Date | null = null

  const client = new ApiClient({
    name: CONGRESS_SOURCE,
    minIntervalMs: opts.minIntervalMs ?? (mode === 'full' ? 750 : 100),
    maxRequests: opts.maxRequests ?? (mode === 'full' ? Number.MAX_SAFE_INTEGER : 400),
    deadline: opts.deadline,
    fetchImpl: opts.fetchImpl,
    sleep: opts.sleep,
  })
  const url = (path: string, params: Record<string, string | number | undefined> = {}) => {
    const q = new URLSearchParams({ format: 'json' })
    for (const [k, v] of Object.entries(params)) if (v !== undefined) q.set(k, String(v))
    q.set('api_key', key ?? '')
    return `${BASE_URL}${path}?${q}`
  }

  async function* paged<T>(path: string, field: string, params: Record<string, string | number | undefined> = {}): AsyncGenerator<T> {
    for (let offset = 0; ; offset += PAGE) {
      const res = await client.getJson<Record<string, unknown>>(url(path, { ...params, limit: PAGE, offset }))
      const items = (res[field] as T[] | undefined) ?? []
      yield* items
      const next = (res.pagination as { next?: string } | undefined)?.next
      if (!next || items.length < PAGE) return
    }
  }

  async function knownKeys(): Promise<Set<string>> {
    if (!supabase) return new Set()
    const { data: source } = await supabase.from('sources').select('id').eq('slug', CONGRESS_SOURCE).maybeSingle()
    if (!source) return new Set()
    const keys = new Set<string>()
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from('content_items').select('external_id').eq('source_id', source.id).range(from, from + 999)
      if (error) throw new Error(`[us-congress] known items read failed: ${error.message}`)
      for (const r of data ?? []) keys.add(r.external_id as string)
      if (!data || data.length < 1000) return keys
    }
  }

  async function candidates(since: Date | null): Promise<Candidate[]> {
    const range = since ? { fromDateTime: isoUtc(since), toDateTime: isoUtc(now) } : {}
    const found = new Map<string, Candidate>()
    const add = (b: { congress: number; type: string; number: string | number; updateDate?: string }, why: Why) => {
      const type = String(b.type).toUpperCase() as BillType
      if (!URL_TYPE[type] || !congresses.includes(Number(b.congress))) return null
      const k = congressBillKey({ congress: Number(b.congress), type, number: String(b.number) })
      const c = found.get(k) ?? { key: k, congress: Number(b.congress), type, number: String(b.number), updateDate: b.updateDate ?? '', why: new Set() }
      c.why.add(why)
      if (b.updateDate && b.updateDate > c.updateDate) c.updateDate = b.updateDate
      found.set(k, c)
      return c
    }

    const known = await knownKeys()
    const nycSponsored = new Set<string>()
    // F1: what NYC members sponsored this Congress (lists run newest first)
    for (const id of NYC_MEMBER_IDS) {
      for await (const item of paged<CongressListBill & { introducedDate?: string }>(`/member/${id}/sponsored-legislation`, 'sponsoredLegislation')) {
        if (!item.type || !item.number) continue
        if (item.congress < Math.min(...congresses)) break
        if (congresses.includes(item.congress)) nycSponsored.add(congressBillKey(item))
      }
    }
    // F3 by CRS summary text
    for (const congress of congresses) {
      for await (const s of paged<{ bill?: CongressListBill; text?: string; updateDate?: string }>(`/summaries/${congress}`, 'summaries', { ...range, sort: 'updateDate+asc' })) {
        const text = stripHtml(s.text)
        if (s.bill && mentionsNyc(text)) {
          const c = add({ ...s.bill, updateDate: s.updateDate ?? s.bill.updateDate }, 'summary')
          if (c) c.summary = text
        }
      }
    }
    // Every bill updated in the window, kept only if it may qualify
    for (const congress of congresses) {
      for await (const b of paged<CongressListBill>(`/bill/${congress}`, 'bills', { ...range, sort: 'updateDate+asc' })) {
        const k = congressBillKey(b)
        const qualifies = nycSponsored.has(k) || known.has(k) || mentionsNyc(b.title) || mayHaveAdvanced(b) || found.has(k)
        if (!qualifies) continue
        const c = add(b, nycSponsored.has(k) ? 'nyc_member' : known.has(k) ? 'known' : 'list')
        c?.why.add('list')
      }
    }
    // A full load also takes F1 bills the list didn't return
    if (mode === 'full') for (const k of nycSponsored) if (!found.has(k)) {
      const [congress, rest] = k.split(':')
      const m = rest.match(/^([A-Z]+)(\d+)$/)
      if (m) add({ congress: Number(congress), type: m[1], number: m[2] }, 'nyc_member')
    }
    return [...found.values()].sort((a, b) => a.updateDate.localeCompare(b.updateDate) || a.key.localeCompare(b.key))
  }

  async function bundle(c: Candidate): Promise<CongressBundle | null> {
    const base = `/bill/${c.congress}/${c.type.toLowerCase()}/${c.number}`
    const detail = (await client.getJson<{ bill?: CongressBillDetail }>(url(base))).bill
    if (!detail) return null
    const actions: CongressAction[] = []
    if (detail.actions?.count !== 0) for await (const a of paged<CongressAction>(`${base}/actions`, 'actions')) actions.push(a)
    const bundleSoFar: CongressBundle = { bill: detail, actions, cosponsors: [], summary: c.summary ?? null }
    // Not admitted after all (the list hint was loose): toContentItem skips it, no more requests
    if (!admittedBy(bundleSoFar).length) return bundleSoFar
    if (detail.cosponsors?.count) for await (const p of paged<CongressCosponsor>(`${base}/cosponsors`, 'cosponsors')) bundleSoFar.cosponsors.push(p)
    if (!bundleSoFar.summary && detail.summaries?.count) {
      const res = await client.getJson<{ summaries?: { text?: string; updateDate?: string; actionDate?: string }[] }>(url(`${base}/summaries`))
      const latest = [...(res.summaries ?? [])].sort((a, b) => `${a.actionDate}${a.updateDate}`.localeCompare(`${b.actionDate}${b.updateDate}`)).pop()
      bundleSoFar.summary = stripHtml(latest?.text)
    }
    return bundleSoFar
  }

  return {
    slug: CONGRESS_SOURCE,
    get fullScan() {
      return false // admission depends on activity, so an item never "disappears"; nothing is pruned
    },

    async *fetchChanged(since) {
      if (!key) {
        console.warn('[us-congress] CONGRESS_API_KEY is not set; skipping (source stays at its watermark)')
        return
      }
      if (mode === 'updates' && !since) {
        console.warn('[us-congress] no watermark yet: run scripts/backfill-legislature.ts us first; skipping')
        return
      }
      let resumePoint: Date | null = null
      try {
        const list = await candidates(mode === 'full' ? null : since)
        for (const c of list) {
          if (c.updateDate) {
            const at = new Date(c.updateDate.length === 10 ? `${c.updateDate}T00:00:00Z` : c.updateDate)
            if (!Number.isNaN(at.getTime())) resumePoint = at
          }
          const b = await bundle(c)
          if (b) yield b
        }
        watermark = now
      } catch (err) {
        if (!(err instanceof BudgetExhausted)) throw err
        console.warn(`[us-congress] request budget reached after ${client.requests} requests; resuming next run`)
        watermark = mode === 'updates' ? resumePoint : null
      }
    },

    toContentItem: (b) => toContentItem(b, now),
    nextWatermark: () => watermark,
  }
}
