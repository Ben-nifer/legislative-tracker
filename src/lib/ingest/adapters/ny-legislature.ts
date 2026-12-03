import type { SupabaseClient } from '@supabase/supabase-js'
import { ApiClient, BudgetExhausted, HttpError, fromNyLocal, toNyLocal } from '../http'
import roster from '../representatives/ny-roster.json'
import { nameSlug, type RosterMember } from '../representatives/roster'
import type { NormalizedItem, PersonRole, SourceAdapter, Stage } from '../types'

// NY State Legislature (sprint 2026-12 A2; gov-expert-brief §1.1–§1.4, §1.6).
// NY Senate Open Legislation API v3, both chambers. Ships disabled (decision M3).
//
// What is ingested: every S and A bill of the current session (and the next one
// once its prefiled bills exist), never resolutions (brief §1.4 S1–S2). A
// Senate bill and its Assembly "same-as" twin become ONE item (§1.3).
//
// How (API change of 2026-12-01: 10 req/s, 4 concurrent, no `full=true` on
// listings/updates): list IDs (or read the update feed), then fetch each bill
// on its own, sequentially ≥ 100 ms apart. Daily cron = updates mode; the first
// load is scripts/backfill-legislature.ts (full mode, ~20k requests, ~40 min).

export const NY_SOURCE = 'ny-legislature'
const BASE_URL = 'https://legislation.nysenate.gov/api/3'
const PAGE = 1000

// ---------------------------------------------------------------------------
// API shapes (docs/api/bills.rst; only the fields we read)
// ---------------------------------------------------------------------------

export interface NyMember {
  memberId?: number
  shortName?: string
  fullName?: string
  districtCode?: number | null
  chamber?: 'SENATE' | 'ASSEMBLY'
}

export interface NyBillId {
  basePrintNo: string
  session: number
  printNo?: string
  version?: string
}

export interface NyStatus {
  statusType: string
  statusDesc?: string
  actionDate?: string | null
  committeeName?: string | null
  billCalNo?: number | null
}

export interface NyBill {
  basePrintNo: string
  session: number
  printNo?: string
  billType?: { chamber?: 'SENATE' | 'ASSEMBLY'; desc?: string; resolution?: boolean }
  title?: string | null
  activeVersion?: string
  year?: number
  publishedDateTime?: string | null
  substitutedBy?: { basePrintNo: string; session: number } | null
  sponsor?: { member?: NyMember | null; budget?: boolean; rules?: boolean } | null
  summary?: string | null
  signed?: boolean
  status?: NyStatus | null
  milestones?: { items?: NyStatus[] } | null
  amendments?: {
    items?: Record<
      string,
      {
        sameAs?: { items?: NyBillId[] } | null
        lawSection?: string | null
        lawCode?: string | null
        actClause?: string | null
        coSponsors?: { items?: NyMember[] } | null
        multiSponsors?: { items?: NyMember[] } | null
        uniBill?: boolean
      }
    >
  } | null
  approvalMessage?: { chapter?: number | null } | null
  actions?: { items?: { date?: string; chamber?: string; sequenceNo?: number; text?: string }[] } | null
  previousVersions?: { items?: NyBillId[] } | null
}

interface NyResponse<T> {
  success: boolean
  message?: string
  total?: number
  offsetEnd?: number
  result: T
}

interface UpdateToken {
  id: { basePrintNo: string; session: number }
  processedDateTime?: string
  sourceDateTime?: string
}

// ---------------------------------------------------------------------------
// Sessions (brief §1.1, R1)
// ---------------------------------------------------------------------------

export const sessionOf = (year: number) => (year % 2 === 1 ? year : year - 1)

// The session in progress, plus the next one from mid-November of the even year
// (bills are prefiled after the election)
export function activeSessions(now: Date): number[] {
  const year = Number(toNyLocal(now).slice(0, 4))
  const current = sessionOf(year)
  const month = Number(toNyLocal(now).slice(5, 7))
  return year % 2 === 0 && month >= 11 ? [current, current + 2] : [current]
}

export const sessionEnded = (session: number, now: Date) => toNyLocal(now).slice(0, 10) >= `${session + 2}-01-01`

// ---------------------------------------------------------------------------
// Bills we keep: S and A only (resolution types J/B/R/K/C/E/L are skipped)
// ---------------------------------------------------------------------------

export const isStateBill = (b: { basePrintNo: string; billType?: { resolution?: boolean } }) =>
  /^[SA]\d+$/.test(b.basePrintNo) && !b.billType?.resolution

// ---------------------------------------------------------------------------
// Stage (brief §1.2): the furthest step reached this calendar year, not the
// current status alone (statuses cycle as a bill moves to the other house)
// ---------------------------------------------------------------------------

export const STATUS_TYPES = [
  'INTRODUCED',
  'IN_ASSEMBLY_COMM',
  'IN_SENATE_COMM',
  'ASSEMBLY_FLOOR',
  'SENATE_FLOOR',
  'PASSED_ASSEMBLY',
  'PASSED_SENATE',
  'DELIVERED_TO_GOV',
  'SIGNED_BY_GOV',
  'VETOED',
  'STRICKEN',
  'LOST',
  'SUBSTITUTED',
  'ADOPTED',
  'POCKET_APPROVAL',
] as const

// Progress steps; terminal statuses are handled separately
const STEP: Record<string, { rank: number; stage: Stage }> = {
  INTRODUCED: { rank: 0, stage: 'introduced' },
  IN_SENATE_COMM: { rank: 1, stage: 'in_committee' },
  IN_ASSEMBLY_COMM: { rank: 1, stage: 'in_committee' },
  SENATE_FLOOR: { rank: 2, stage: 'passed_committee' },
  ASSEMBLY_FLOOR: { rank: 2, stage: 'passed_committee' },
  PASSED_SENATE: { rank: 3, stage: 'passed_chamber' },
  PASSED_ASSEMBLY: { rank: 3, stage: 'passed_chamber' },
  DELIVERED_TO_GOV: { rank: 4, stage: 'passed_chamber' },
}

const TERMINAL: Record<string, { stage: Stage; deadReason?: string }> = {
  SIGNED_BY_GOV: { stage: 'enacted' },
  POCKET_APPROVAL: { stage: 'enacted' },
  ADOPTED: { stage: 'enacted' },
  VETOED: { stage: 'vetoed' },
  STRICKEN: { stage: 'dead', deadReason: 'withdrawn' },
  LOST: { stage: 'dead', deadReason: 'did_not_pass' },
}

export interface BillStage {
  stage: Stage | undefined
  deadReason?: string
  chambersPassed: ('senate' | 'assembly')[]
  atExecutive: boolean
  substituted: boolean
  unmapped?: string
}

export function billStage(bill: NyBill): BillStage {
  const status = bill.status?.statusType
  const result: BillStage = { stage: undefined, chambersPassed: [], atExecutive: false, substituted: status === 'SUBSTITUTED' }
  if (!status) return result

  const terminal = TERMINAL[status]
  // Only this calendar year's milestones count: first-year passages are undone
  // when the bill is returned to committee at the end of year one (brief §1.2)
  const year = (bill.status?.actionDate ?? '').slice(0, 4)
  const milestones = [...(bill.milestones?.items ?? []), bill.status!].filter((m) => !year || (m.actionDate ?? '').slice(0, 4) === year)
  for (const m of milestones) {
    if (m.statusType === 'PASSED_SENATE' && !result.chambersPassed.includes('senate')) result.chambersPassed.push('senate')
    if (m.statusType === 'PASSED_ASSEMBLY' && !result.chambersPassed.includes('assembly')) result.chambersPassed.push('assembly')
  }
  result.atExecutive = status === 'DELIVERED_TO_GOV'

  if (terminal) return { ...result, stage: terminal.stage, deadReason: terminal.deadReason }
  if (status === 'SUBSTITUTED') return result // folded into its replacement; never an item on its own

  let best: { rank: number; stage: Stage } | undefined
  for (const m of milestones) {
    const step = STEP[m.statusType]
    if (step && (!best || step.rank > best.rank)) best = step
  }
  if (!STEP[status]) result.unmapped = status
  return { ...result, stage: best?.stage }
}

const STAGE_ORDER: Stage[] = ['dead', 'introduced', 'in_committee', 'hearing_scheduled', 'passed_committee', 'passed_chamber', 'vetoed', 'enacted']
const stageRank = (s: Stage | undefined) => (s ? STAGE_ORDER.indexOf(s) : -1)

// ---------------------------------------------------------------------------
// Same-as groups (brief §1.3)
// ---------------------------------------------------------------------------

export const billKey = (b: { basePrintNo: string; session: number }) => `${b.session}:${b.basePrintNo}`

function activeAmendment(bill: NyBill) {
  const items = bill.amendments?.items ?? {}
  return items[bill.activeVersion ?? ''] ?? items[''] ?? Object.values(items)[0]
}

export function sameAsKeys(bill: NyBill): string[] {
  const keys = (activeAmendment(bill)?.sameAs?.items ?? []).map((s) => billKey({ basePrintNo: s.basePrintNo, session: s.session ?? bill.session }))
  if (bill.substitutedBy?.basePrintNo) keys.push(billKey({ basePrintNo: bill.substitutedBy.basePrintNo, session: bill.substitutedBy.session ?? bill.session }))
  return [...new Set(keys)].filter((k) => /:[SA]\d+$/.test(k) && k !== billKey(bill))
}

// Primary bill: (1) the substituting bill, (2) the higher stage, (3) the earlier
// publish time, (4) the Senate bill — a deterministic tie-break only
export function primaryBill(group: NyBill[]): NyBill {
  const substituting = new Set(group.flatMap((b) => (b.substitutedBy?.basePrintNo ? [b.substitutedBy.basePrintNo] : [])))
  return [...group].sort((a, b) => {
    const subst = Number(substituting.has(b.basePrintNo)) - Number(substituting.has(a.basePrintNo))
    if (subst) return subst
    const stage = stageRank(billStage(b).stage) - stageRank(billStage(a).stage)
    if (stage) return stage
    const pub = (a.publishedDateTime ?? '9999').localeCompare(b.publishedDateTime ?? '9999')
    if (pub) return pub
    return Number(b.basePrintNo.startsWith('S')) - Number(a.basePrintNo.startsWith('S'))
  })[0]
}

// Stable identity: the earliest-published bill in the group. A companion is
// always published after its group's first bill, so the ID never changes
// (brief §1.3 "first print number seen"; R8)
export function groupExternalId(group: NyBill[]): string {
  const first = [...group].sort(
    (a, b) => (a.publishedDateTime ?? '9999').localeCompare(b.publishedDateTime ?? '9999') || a.basePrintNo.localeCompare(b.basePrintNo)
  )[0]
  return billKey(first)
}

// ---------------------------------------------------------------------------
// Sponsors → people (review B1). Open Legislation's member object has a memberId,
// shortName ("KRUEGER", "RIVERA J") and districtCode but no OpenStates/roster ID,
// and OpenStates carries no Open Leg member IDs. So a sponsor is matched to the
// A1 roster by chamber + district + tenure overlapping the bill's session + name.
// No match (a former member, a name that doesn't agree) → no person link.
// ---------------------------------------------------------------------------

const ROSTER = (roster as { members: RosterMember[] }).members.filter((m) => m.body === 'ny-senate' || m.body === 'ny-assembly')

const nameTokens = (name: string) => nameSlug(name).split('-').filter((t) => t.length > 1)

export function matchSponsor(member: NyMember, chamber: 'senate' | 'assembly', session: number, people: RosterMember[] = ROSTER): string | null {
  if (!member.districtCode) return null
  const body = chamber === 'senate' ? 'ny-senate' : 'ny-assembly'
  const sessionStart = `${session}-01-01`
  const sessionEnd = `${session + 1}-12-31`
  const wanted = nameTokens(member.shortName || member.fullName?.split(/\s+/).pop() || '')
  if (!wanted.length) return null
  const hits = people.filter((p) => {
    if (p.body !== body || p.district !== String(member.districtCode) || !p.openstatesId) return false
    if (p.termStart > sessionEnd || p.termEnd < sessionStart) return false
    const have = new Set(nameTokens(p.fullName))
    return wanted.every((t) => have.has(t))
  })
  return hits.length === 1 ? hits[0].openstatesId : null
}

// ---------------------------------------------------------------------------
// Normalization
// ---------------------------------------------------------------------------

// Albany's ways of saying "only New York City" (brief §1.4 S3)
const NYC_PATTERNS = [
  /\bcity of new york\b/i,
  /\bnew york city\b/i,
  /\bcity having a population of one million or more\b/i,
  // Not the MTA: it serves 12 counties (review 5.3)
  /\bnew york city transit authority\b/i,
  /\bnew york city housing authority\b/i,
  /\bcity school district of the city of new york\b/i,
  /\brent stabilization law of nineteen hundred sixty-nine\b/i,
  /\bNYC (Ad ?Cd|Chart)\b/,
]

export function isNycSpecific(texts: (string | null | undefined)[]): boolean {
  return texts.some((t) => !!t && NYC_PATTERNS.some((p) => p.test(t)))
}

const CONSTITUTIONAL = /proposing an amendment to .*constitution/i

// Public pages: Senate bills on nysenate.gov, Assembly bills on nyassembly.gov
export function billUrl(b: { basePrintNo: string; session: number }): string {
  if (b.basePrintNo.startsWith('A')) {
    const number = b.basePrintNo.slice(1).padStart(5, '0')
    return `https://nyassembly.gov/leg/?bn=A${number}&term=${b.session}`
  }
  return `https://www.nysenate.gov/legislation/bills/${b.session}/${b.basePrintNo}`
}

const displayNo = (printNo: string) => `${printNo[0]}.${printNo.slice(1)}`

function chapterOf(bill: NyBill): number | null {
  if (bill.approvalMessage?.chapter) return bill.approvalMessage.chapter
  for (const a of bill.actions?.items ?? []) {
    const m = a.text?.match(/\bCHAP(?:TER|\.)\s*(\d+)/i)
    if (m) return Number(m[1])
  }
  return null
}

const day = (value: string | null | undefined) => (value && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null)

export function toContentItem(group: NyBill[], now: Date = new Date()): NormalizedItem | null {
  // Fixed order (Senate first, then print number) so the item never depends on fetch order
  const bills = group
    .filter(isStateBill)
    .sort((a, b) => Number(b.basePrintNo.startsWith('S')) - Number(a.basePrintNo.startsWith('S')) || a.basePrintNo.localeCompare(b.basePrintNo))
  if (!bills.length) return null
  // A substituted bill alone is never an item: its replacement carries it
  if (bills.every((b) => b.status?.statusType === 'SUBSTITUTED')) return null

  const primary = primaryBill(bills)
  const title = primary.title?.trim()
  if (!title) return null

  const stages = new Map(bills.map((b) => [b.basePrintNo, billStage(b)]))
  const primaryStage = stages.get(primary.basePrintNo)!
  for (const [printNo, s] of stages) {
    if (s.unmapped) console.warn(`[ny-legislature] unmapped status "${s.unmapped}" on ${primary.session}:${printNo}`)
  }

  const chambersPassed = [...new Set(bills.flatMap((b) => stages.get(b.basePrintNo)!.chambersPassed))].sort() as ('assembly' | 'senate')[]
  let stage = primaryStage.stage
  let deadReason = primaryStage.deadReason
  // Group never goes below what any of its bills reached (a twin can carry passage)
  if (!['enacted', 'vetoed', 'dead'].includes(stage ?? '') && chambersPassed.length) stage = 'passed_chamber'
  const atExecutive = bills.some((b) => stages.get(b.basePrintNo)!.atExecutive)

  // Session end (brief §1.2): anything short of "passed both houses" dies. Bills
  // waiting on the Governor keep their stage; his clock runs into January.
  const ended = sessionEnded(primary.session, now)
  const live = stage === 'enacted' || stage === 'vetoed' || stage === 'dead'
  if (ended && !live && !(chambersPassed.length === 2 || atExecutive)) {
    stage = 'dead'
    deadReason = 'session_ended'
  }

  // People: each house bill's sponsor is primary; cosponsors (Senate coSponsors,
  // Assembly coSponsors + multiSponsors) are sponsors. Budget/Rules bills have none.
  // Credit follows the PERSON (review B1): a sponsor links only when they match a
  // roster member by chamber, district, tenure and name; never the seat's holder.
  const people = new Map<string, PersonRole>()
  const sponsorIds: Record<string, string | null> = {} // nyleg:{memberId} → matched OpenStates ID
  const credit = (m: NyMember | null | undefined, chamber: 'senate' | 'assembly', role: PersonRole) => {
    if (!m) return
    const person = matchSponsor(m, chamber, primary.session)
    if (m.memberId) sponsorIds[`nyleg:${m.memberId}`] = person
    if (person && (role === 'primary_sponsor' || !people.has(person))) people.set(person, role)
  }
  for (const b of bills) {
    const chamber = b.basePrintNo.startsWith('S') ? 'senate' : 'assembly'
    if (!b.sponsor?.budget && !b.sponsor?.rules) credit(b.sponsor?.member, chamber, 'primary_sponsor')
  }
  for (const b of bills) {
    const chamber = b.basePrintNo.startsWith('S') ? 'senate' : 'assembly'
    const amendment = activeAmendment(b)
    for (const m of [...(amendment?.coSponsors?.items ?? []), ...(amendment?.multiSponsors?.items ?? [])]) credit(m, chamber, 'sponsor')
  }

  // Places: the state, plus each house sponsor's district (who filed it, not where it applies — R7)
  const places: NormalizedItem['places'] = [{ type: 'state', id: 'NY' }]
  for (const b of bills) {
    const d = b.sponsor?.member?.districtCode
    if (!d || b.sponsor?.budget || b.sponsor?.rules) continue
    places.push({ type: b.basePrintNo.startsWith('S') ? 'state_senate' : 'assembly', id: String(d) })
  }

  const dates = bills.flatMap((b) => [
    day(b.status?.actionDate),
    ...(b.milestones?.items ?? []).map((m) => day(m.actionDate)),
    ...(b.actions?.items ?? []).map((a) => day(a.date)),
    day(b.publishedDateTime),
  ])
  const today = toNyLocal(now).slice(0, 10)
  const lastActivity = dates.filter((d): d is string => !!d && d <= today).sort().pop()
  if (!lastActivity) return null
  const introduced = bills.map((b) => day(b.publishedDateTime)).filter((d): d is string => !!d).sort()[0]

  const amendment = activeAmendment(primary)
  const printNumbers = bills.map((b) => b.basePrintNo).sort((a, b) => Number(b.startsWith('S')) - Number(a.startsWith('S')) || a.localeCompare(b))
  const chapter = chapterOf(primary)
  const previous = [...new Set(bills.flatMap((b) => (b.previousVersions?.items ?? []).map(billKey)))]

  return {
    externalId: groupExternalId(bills),
    itemType: 'bill',
    title,
    summary: primary.summary?.trim() || null,
    url: billUrl(primary),
    jurisdictionLevel: 'state',
    legislatureSlug: primary.basePrintNo.startsWith('S') ? 'ny-senate' : 'ny-assembly',
    stage,
    statusRaw: primary.status?.statusType,
    introducedAt: introduced,
    lastActivityAt: lastActivity,
    isDead: stage === 'dead',
    places: [...new Map(places.map((p) => [`${p.type}:${p.id}`, p])).values()],
    people: [...people].map(([legislatorExternalId, role]) => ({ legislatorExternalId, role })),
    metadata: {
      session: primary.session,
      print_numbers: printNumbers,
      primary_print_no: primary.basePrintNo,
      display_numbers: printNumbers.map(displayNo).join(' / '),
      chambers_passed: chambersPassed,
      at_executive: atExecutive,
      ...(primary.status?.statusDesc ? { status_desc: primary.status.statusDesc } : {}),
      ...(primary.status?.committeeName ? { committee: primary.status.committeeName } : {}),
      ...(chapter ? { chapter: `Chapter ${chapter} of ${(primary.status?.actionDate ?? '').slice(0, 4) || primary.session}` } : {}),
      ...(deadReason ? { dead_reason: deadReason } : {}),
      ...(isNycSpecific([title, amendment?.actClause, amendment?.lawSection, amendment?.lawCode]) ? { nyc_specific: true } : {}),
      ...(primary.sponsor?.budget ? { budget_bill: true } : {}),
      ...(primary.sponsor?.rules ? { rules_bill: true } : {}),
      ...(CONSTITUTIONAL.test(title) ? { constitutional_amendment: true } : {}),
      ...(amendment?.lawSection ? { law_section: amendment.lawSection } : {}),
      ...(previous.length ? { previous_versions: previous } : {}),
      ...(Object.keys(sponsorIds).length ? { sponsor_matches: sponsorIds } : {}),
    },
  }
}

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

export interface NyAdapterOptions {
  mode?: 'updates' | 'full' // cron: updates; backfill script: full
  sessions?: number[] // default: activeSessions(now)
  apiKey?: string // default: NYSENATE_API_KEY
  maxRequests?: number // per run; updates default 900 (~2 min), full default unlimited
  deadline?: number // epoch ms
  fetchImpl?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  now?: Date
}

export function createNyLegislatureAdapter(_supabase: SupabaseClient | null, opts: NyAdapterOptions = {}): SourceAdapter<NyBill[]> {
  const now = opts.now ?? new Date()
  const mode = opts.mode ?? 'updates'
  const sessions = opts.sessions ?? activeSessions(now)
  const key = opts.apiKey ?? process.env.NYSENATE_API_KEY
  let watermark: Date | null = null
  let completed = false

  const client = new ApiClient({
    name: NY_SOURCE,
    minIntervalMs: 100, // 10 req/s, one at a time (brief §1.1)
    maxRequests: opts.maxRequests ?? (mode === 'full' ? Number.MAX_SAFE_INTEGER : 900),
    deadline: opts.deadline,
    fetchImpl: opts.fetchImpl,
    sleep: opts.sleep,
  })
  const url = (path: string, params: Record<string, string | number> = {}) =>
    `${BASE_URL}${path}?${new URLSearchParams({ ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])), key: key ?? '' })}`

  const cache = new Map<string, NyBill | null>()
  async function getBill(k: string): Promise<NyBill | null> {
    if (cache.has(k)) return cache.get(k)!
    const [session, printNo] = k.split(':')
    let bill: NyBill | null = null
    try {
      const res = await client.getJson<NyResponse<NyBill>>(url(`/bills/${session}/${printNo}`, { view: 'with_refs_no_fulltext' }))
      bill = res.success ? res.result : null
    } catch (err) {
      if (!(err instanceof HttpError && err.status === 404)) throw err
    }
    cache.set(k, bill)
    return bill
  }

  // The bill plus every same-as companion (and its replacement), transitively
  async function getGroup(k: string): Promise<NyBill[]> {
    const group = new Map<string, NyBill>()
    const queue = [k]
    while (queue.length && group.size < 6) {
      const next = queue.shift()!
      if (group.has(next)) continue
      const bill = await getBill(next)
      if (!bill) continue
      group.set(next, bill)
      queue.push(...sameAsKeys(bill).filter((s) => !group.has(s)))
    }
    return [...group.values()]
  }

  async function* idsFull(): AsyncGenerator<string> {
    for (const session of sessions) {
      for (let offset = 1; ; offset += PAGE) {
        const res = await client.getJson<NyResponse<{ items: NyBillId[] }>>(url(`/bills/${session}`, { idsOnly: 'true', limit: PAGE, offset }))
        const items = res.result?.items ?? []
        for (const id of items) if (/^[SA]\d+$/.test(id.basePrintNo)) yield billKey(id)
        if (items.length < PAGE) break
      }
    }
  }

  // Update tokens, oldest first, with the processed time of each
  async function* idsUpdated(since: Date): AsyncGenerator<{ key: string; at: Date }> {
    const from = toNyLocal(since)
    const to = toNyLocal(now)
    for (let offset = 1; ; offset += PAGE) {
      const res = await client.getJson<NyResponse<{ items: UpdateToken[] }>>(
        url(`/bills/updates/${from}/${to}`, { type: 'processed', order: 'asc', limit: PAGE, offset })
      )
      const items = res.result?.items ?? []
      for (const t of items) {
        if (!sessions.includes(t.id.session) || !/^[SA]\d+$/.test(t.id.basePrintNo)) continue
        yield { key: billKey(t.id), at: fromNyLocal(t.processedDateTime ?? to) }
      }
      if (items.length < PAGE) break
    }
  }

  return {
    slug: NY_SOURCE,
    // Only a complete whole-catalog read may prune (the runner reads this after the loop)
    get fullScan() {
      return mode === 'full' && !opts.sessions && completed
    },

    async *fetchChanged(since) {
      if (!key) {
        console.warn('[ny-legislature] NYSENATE_API_KEY is not set; skipping (source stays at its watermark)')
        return
      }
      if (mode === 'updates' && !since) {
        console.warn('[ny-legislature] no watermark yet: run scripts/backfill-legislature.ts ny first; skipping')
        return
      }
      const emitted = new Set<string>()
      // Updates mode: processed time of the token being handled. The feed's
      // `from` is inclusive, so resuming there re-reads it (idempotent).
      let resumePoint: Date | null = null
      try {
        if (mode === 'full') {
          for await (const k of idsFull()) {
            if (emitted.has(k)) continue
            const group = await getGroup(k)
            group.forEach((b) => emitted.add(billKey(b)))
            if (group.length) yield group
          }
        } else {
          for await (const t of idsUpdated(since!)) {
            resumePoint = t.at
            if (emitted.has(t.key)) continue
            const group = await getGroup(t.key)
            group.forEach((b) => emitted.add(billKey(b)))
            if (group.length) yield group
          }
        }
        watermark = now
        completed = true
      } catch (err) {
        if (!(err instanceof BudgetExhausted)) throw err
        // Stopped early: the next run starts where this one stopped
        console.warn(`[ny-legislature] request budget reached after ${client.requests} requests; resuming next run`)
        watermark = mode === 'updates' ? resumePoint : null
      }
    },

    toContentItem: (group) => toContentItem(group, now),
    nextWatermark: () => watermark,
  }
}
