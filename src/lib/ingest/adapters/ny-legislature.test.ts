import { describe, expect, it } from 'vitest'
import billS1234 from './fixtures/ny-legislature/bill-S1234-2025.json'
import billA5678 from './fixtures/ny-legislature/bill-A5678-2025.json'
import listing from './fixtures/ny-legislature/listing-ids-2025.json'
import updates from './fixtures/ny-legislature/updates-2026-11-30.json'
import {
  STATUS_TYPES,
  activeSessions,
  billStage,
  billUrl,
  createNyLegislatureAdapter,
  groupExternalId,
  isNycSpecific,
  primaryBill,
  sessionEnded,
  toContentItem,
  matchSponsor,
  type NyBill,
  type NyMember,
  type NyStatus,
} from './ny-legislature'
import { resolveItem } from '../run'
import { fromNyLocal, toNyLocal } from '../http'

// Fixtures follow the documented Open Legislation v3 single-bill, listing and
// update-token responses (docs/api/bills.rst, migration.rst; nysenate/OpenLegislation).
const NOW = new Date('2026-12-01T12:00:00Z')
// OpenStates person IDs from the A1 roster snapshot
const GOUNARDES = 'ocd-person/ae1f415b-958c-4a4c-805b-626e6eca5fe3'
const KRUEGER = 'ocd-person/638d1d66-ccbe-4107-b7fb-f3d22cb2ec9c'
const MYRIE = 'ocd-person/52c0e400-2385-4c12-8bf4-6b9205c18eb2'
const SIMON = 'ocd-person/21da6116-bec3-44a4-9e0b-a68eef91222d'
const POWERS = 'ocd-person/c99b7832-4dae-4ad3-b94a-41b50f99fd8f'
const MORENO = 'ocd-person/6c065b35-fb5f-42fe-95e8-663c823d5386'
const BOTTCHER = 'ocd-person/d55adf3d-ba23-47c8-a844-ee28227983c0'
const S1234 = billS1234.result as NyBill
const A5678 = billA5678.result as NyBill

const status = (statusType: string, actionDate = '2026-03-01'): NyStatus => ({ statusType, statusDesc: statusType, actionDate })

function bill(overrides: Partial<NyBill> = {}): NyBill {
  return {
    basePrintNo: 'S100',
    session: 2025,
    billType: { chamber: 'SENATE', resolution: false },
    title: 'Relates to street vending permits',
    activeVersion: '',
    publishedDateTime: '2025-01-08T10:00:00',
    sponsor: { member: { fullName: 'Jessica Ramos', districtCode: 13 }, budget: false, rules: false },
    summary: null,
    status: status('IN_SENATE_COMM'),
    milestones: { items: [status('IN_SENATE_COMM')] },
    amendments: { items: { '': {} } },
    ...overrides,
  }
}

describe('status → stage (brief §1.2): all 15 statuses, none unmapped', () => {
  const expected: Record<string, ReturnType<typeof billStage>['stage'] | 'folded'> = {
    INTRODUCED: 'introduced',
    IN_ASSEMBLY_COMM: 'in_committee',
    IN_SENATE_COMM: 'in_committee',
    ASSEMBLY_FLOOR: 'passed_committee',
    SENATE_FLOOR: 'passed_committee',
    PASSED_ASSEMBLY: 'passed_chamber',
    PASSED_SENATE: 'passed_chamber',
    DELIVERED_TO_GOV: 'passed_chamber',
    SIGNED_BY_GOV: 'enacted',
    VETOED: 'vetoed',
    STRICKEN: 'dead',
    LOST: 'dead',
    SUBSTITUTED: 'folded',
    ADOPTED: 'enacted',
    POCKET_APPROVAL: 'enacted',
  }

  it('covers the whole BillStatusType enum', () => {
    expect(Object.keys(expected).sort()).toEqual([...STATUS_TYPES].sort())
  })

  for (const s of STATUS_TYPES) {
    it(`${s} → ${expected[s]}`, () => {
      const result = billStage(bill({ status: status(s), milestones: { items: [status(s)] } }))
      expect(result.unmapped).toBeUndefined()
      if (expected[s] === 'folded') {
        expect(result.substituted).toBe(true)
        expect(toContentItem([bill({ status: status(s) })], NOW)).toBeNull()
      } else expect(result.stage).toBe(expected[s])
    })
  }

  it('keeps the furthest step: passed the Senate, now in Assembly committee', () => {
    const b = bill({ status: status('IN_ASSEMBLY_COMM', '2026-05-13'), milestones: { items: [status('IN_SENATE_COMM', '2026-01-07'), status('PASSED_SENATE', '2026-05-12'), status('IN_ASSEMBLY_COMM', '2026-05-13')] } })
    expect(billStage(b)).toMatchObject({ stage: 'passed_chamber', chambersPassed: ['senate'] })
  })

  it('resets a first-year passage once the bill is back in committee the next year', () => {
    const b = bill({ status: status('IN_SENATE_COMM', '2026-01-07'), milestones: { items: [status('PASSED_SENATE', '2025-06-10'), status('IN_SENATE_COMM', '2026-01-07')] } })
    expect(billStage(b)).toMatchObject({ stage: 'in_committee', chambersPassed: [] })
  })

  it('names why a bill died', () => {
    expect(billStage(bill({ status: status('STRICKEN') })).deadReason).toBe('withdrawn')
    expect(billStage(bill({ status: status('LOST') })).deadReason).toBe('did_not_pass')
  })
})

describe('same-as dedupe (brief §1.3)', () => {
  it('turns S1234 + A5678 into one item, the substituting Senate bill primary', () => {
    const item = toContentItem([A5678, S1234], NOW)!
    expect(item.externalId).toBe('2025:S1234') // earliest published: stable
    expect(item.metadata).toMatchObject({
      print_numbers: ['S1234', 'A5678'],
      primary_print_no: 'S1234',
      display_numbers: 'S.1234 / A.5678',
      chambers_passed: ['assembly', 'senate'],
      at_executive: true,
      nyc_specific: true,
      previous_versions: ['2023:S7001'],
    })
    expect(item).toMatchObject({
      itemType: 'bill',
      jurisdictionLevel: 'state',
      legislatureSlug: 'ny-senate',
      stage: 'passed_chamber',
      statusRaw: 'DELIVERED_TO_GOV',
      isDead: false,
      url: 'https://www.nysenate.gov/legislation/bills/2025/S1234',
      introducedAt: '2025-01-10',
      lastActivityAt: '2026-11-20',
    })
  })

  it('credits people, not seats: both sponsors primary, cosponsors as sponsors, former members unlinked', () => {
    const item = toContentItem([S1234, A5678], NOW)!
    expect(Object.fromEntries(item.people.map((p) => [p.legislatorExternalId, p.role]))).toEqual({
      [GOUNARDES]: 'primary_sponsor',
      [KRUEGER]: 'sponsor',
      [MYRIE]: 'sponsor',
      [SIMON]: 'primary_sponsor',
      [POWERS]: 'sponsor',
    })
    // MAMDANI (AD 36, now Mayor) is not credited to AD 36's current member, Diana Moreno
    expect(item.people.map((p) => p.legislatorExternalId)).not.toContain(MORENO)
    expect(item.metadata).toMatchObject({ sponsor_matches: { 'nyleg:2202': null, 'nyleg:1101': GOUNARDES } })
    expect(item.places).toEqual([
      { type: 'state', id: 'NY' },
      { type: 'state_senate', id: '26' },
      { type: 'assembly', id: '52' },
    ])
  })

  it('emits the same item whichever bill of the pair is read first', () => {
    const a = toContentItem([S1234, A5678], NOW)!
    const b = toContentItem([A5678, S1234], NOW)!
    expect(a).toEqual(b)
  })

  it('primary order: substituting > higher stage > earlier published > Senate', () => {
    const s = bill({ basePrintNo: 'S9', publishedDateTime: '2025-03-01T00:00:00' })
    const a = bill({ basePrintNo: 'A9', billType: { chamber: 'ASSEMBLY' }, publishedDateTime: '2025-02-01T00:00:00' })
    expect(primaryBill([s, a]).basePrintNo).toBe('A9') // earlier
    expect(primaryBill([s, { ...a, publishedDateTime: s.publishedDateTime }]).basePrintNo).toBe('S9') // tie → Senate
    const aFloor = { ...a, publishedDateTime: '2025-04-01T00:00:00', status: status('ASSEMBLY_FLOOR'), milestones: { items: [status('ASSEMBLY_FLOOR')] } }
    expect(primaryBill([s, aFloor]).basePrintNo).toBe('A9') // higher stage
    const sSubst = { ...s, status: status('SUBSTITUTED'), substitutedBy: { basePrintNo: 'A9', session: 2025 } }
    expect(primaryBill([sSubst, a]).basePrintNo).toBe('A9')
    expect(groupExternalId([s, a])).toBe('2025:A9')
  })

  it('skips resolutions', () => {
    expect(toContentItem([bill({ basePrintNo: 'J500', billType: { chamber: 'SENATE', resolution: true } })], NOW)).toBeNull()
    expect(toContentItem([bill({ basePrintNo: 'K77', billType: { chamber: 'ASSEMBLY', resolution: true } })], NOW)).toBeNull()
  })
})

describe('sponsor → person matching (review B1)', () => {
  const m = (shortName: string, districtCode: number, memberId = 1): NyMember => ({ memberId, shortName, districtCode })
  it('needs chamber, district, tenure in the session and the name to agree', () => {
    expect(matchSponsor(m('KRUEGER', 28), 'senate', 2025)).toBe(KRUEGER)
    expect(matchSponsor(m('KRUEGER', 28), 'assembly', 2025)).toBeNull() // wrong chamber
    expect(matchSponsor(m('KRUEGER', 27), 'senate', 2025)).toBeNull() // wrong district
    expect(matchSponsor(m('HOYLMAN-SIGAL', 47), 'senate', 2025)).toBeNull() // SD 47 is Bottcher now
    expect(matchSponsor(m('BOTTCHER', 47), 'senate', 2025)).toBe(BOTTCHER)
    expect(matchSponsor(m('BOTTCHER', 47), 'senate', 2023)).toBeNull() // not in office that session
    expect(matchSponsor(m('SIMON', 52), 'assembly', 2025)).toBe(SIMON)
    expect(matchSponsor({ districtCode: 52 }, 'assembly', 2025)).toBeNull() // no name, no match
  })
})

describe('session end, labels and flags', () => {
  it('kills unpassed bills on Jan 1 after the session, but not ones awaiting the Governor', () => {
    const jan = new Date('2027-01-02T15:00:00Z')
    expect(sessionEnded(2025, NOW)).toBe(false)
    expect(sessionEnded(2025, jan)).toBe(true)
    const stuck = toContentItem([bill()], jan)!
    expect(stuck).toMatchObject({ stage: 'dead', isDead: true, metadata: { dead_reason: 'session_ended' } })
    const waiting = toContentItem([S1234, A5678], jan)!
    expect(waiting).toMatchObject({ stage: 'passed_chamber', isDead: false })
  })

  it('records the chapter of a signed bill', () => {
    const signed = toContentItem([bill({ status: status('SIGNED_BY_GOV', '2026-09-30'), approvalMessage: { chapter: 412 } })], NOW)!
    expect(signed).toMatchObject({ stage: 'enacted', metadata: { chapter: 'Chapter 412 of 2026' } })
    const fromAction = toContentItem([bill({ status: status('SIGNED_BY_GOV', '2026-09-30'), actions: { items: [{ date: '2026-09-30', text: 'SIGNED CHAP.388' }] } })], NOW)!
    expect(fromAction.metadata).toMatchObject({ chapter: 'Chapter 388 of 2026' })
  })

  it('budget and Rules bills carry no person', () => {
    const item = toContentItem([bill({ sponsor: { member: null, budget: true, rules: false } })], NOW)!
    expect(item.people).toEqual([])
    expect(item.places).toEqual([{ type: 'state', id: 'NY' }])
    expect(item.metadata).toMatchObject({ budget_bill: true })
  })

  it('flags NYC-specific bills and constitutional amendments', () => {
    expect(isNycSpecific(['Relates to the New York city transit authority'])).toBe(true)
    expect(isNycSpecific(['Amd §26-510, NYC Ad Cd'])).toBe(true)
    expect(isNycSpecific(['Relates to state parks'])).toBe(false)
    const ca = toContentItem([bill({ title: 'Concurrent resolution proposing an amendment to section 1 of article 19 of the constitution' })], NOW)!
    expect(ca.metadata).toMatchObject({ constitutional_amendment: true })
  })

  it('links Assembly bills to nyassembly.gov', () => {
    expect(billUrl({ basePrintNo: 'A5678', session: 2025 })).toBe('https://nyassembly.gov/leg/?bn=A05678&term=2025')
  })

  it('ingests the next session once its bills are prefiled', () => {
    expect(activeSessions(new Date('2026-06-01T12:00:00Z'))).toEqual([2025])
    expect(activeSessions(NOW)).toEqual([2025, 2027])
    expect(activeSessions(new Date('2027-02-01T12:00:00Z'))).toEqual([2027])
  })

  it('converts New York local times both ways', () => {
    expect(toNyLocal(new Date('2026-12-01T12:00:00Z'))).toBe('2026-12-01T07:00:00')
    expect(fromNyLocal('2026-11-30T09:06:09.796845').toISOString()).toBe('2026-11-30T14:06:09.796Z')
    expect(fromNyLocal('2026-07-01T09:00:00').toISOString()).toBe('2026-07-01T13:00:00.000Z')
  })
})

describe('ingest runner contract', () => {
  const lookups = {
    legislatureIdBySlug: new Map([['ny-senate', 'leg-senate']]),
    legislatorIdByExternalId: new Map<string, string>(),
    topicIdByKey: new Map<string, string>(),
  }

  it('is idempotent: the same bills hash the same (second run writes 0)', () => {
    lookups.legislatorIdByExternalId = new Map([[GOUNARDES, 'p-gounardes'], [SIMON, 'p-simon']])
    const first = resolveItem(toContentItem([S1234, A5678], NOW)!, lookups, NOW)
    const second = resolveItem(toContentItem([A5678, S1234], NOW)!, lookups, NOW)
    expect(second.row.ingest_hash).toBe(first.row.ingest_hash)
    expect(first.row.people).toEqual([
      { legislator_id: 'p-gounardes', role: 'primary_sponsor' },
      { legislator_id: 'p-simon', role: 'primary_sponsor' },
    ])
    expect(first.unresolvedPeople).toBe(3)
  })
})

describe('fetching (fake API)', () => {
  function fakeApi(routes: Record<string, unknown>) {
    const calls: string[] = []
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = new URL(String(input))
      calls.push(`${url.pathname}${url.search.replace(/([?&])key=[^&]*/, '$1key=…')}`)
      const route = Object.keys(routes).find((r) => url.pathname.endsWith(r))
      if (!route) return new Response('{"success":false}', { status: 404 })
      return new Response(JSON.stringify(routes[route]), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch
    return { calls, fetchImpl }
  }
  const routes = {
    '/bills/2025': listing,
    '/bills/2027': { success: true, result: { items: [], size: 0 } },
    '/bills/2025/S1234': billS1234,
    '/bills/2025/A5678': billA5678,
    '/bills/updates/2026-11-30T00:00:00/2026-12-01T07:00:00': updates,
  }
  const collect = async (gen: AsyncIterable<NyBill[]>) => {
    const out: NyBill[][] = []
    for await (const g of gen) out.push(g)
    return out
  }

  it('does nothing without a key, and keeps the watermark', async () => {
    const { calls, fetchImpl } = fakeApi(routes)
    const adapter = createNyLegislatureAdapter(null, { apiKey: '', fetchImpl, now: NOW, sleep: async () => {} })
    expect(await collect(adapter.fetchChanged(new Date('2026-11-30T05:00:00Z')))).toEqual([])
    expect(calls).toEqual([])
    expect(adapter.nextWatermark!()).toBeNull()
  })

  it('full mode: lists IDs, fetches each S/A bill once, emits one group per same-as pair', async () => {
    const { calls, fetchImpl } = fakeApi(routes)
    const adapter = createNyLegislatureAdapter(null, { mode: 'full', apiKey: 'k', fetchImpl, now: NOW, sleep: async () => {} })
    const groups = await collect(adapter.fetchChanged(null))
    expect(groups.map((g) => g.map((b) => b.basePrintNo))).toEqual([['S1234', 'A5678']])
    expect(calls.filter((c) => c.startsWith('/api/3/bills/2025/'))).toHaveLength(2) // J500, K77 never fetched
    expect(calls.every((c) => !/[?&]full=/.test(c))).toBe(true) // removed 2026-12-01
    expect(adapter.fullScan).toBe(true)
    expect(adapter.nextWatermark!()).toEqual(NOW)
  })

  it('updates mode: reads the feed from the watermark in NY local time', async () => {
    const { calls, fetchImpl } = fakeApi(routes)
    const adapter = createNyLegislatureAdapter(null, { apiKey: 'k', fetchImpl, now: NOW, sleep: async () => {} })
    const groups = await collect(adapter.fetchChanged(new Date('2026-11-30T05:00:00Z')))
    expect(groups).toHaveLength(1)
    expect(calls[0]).toContain('/bills/updates/2026-11-30T00:00:00/2026-12-01T07:00:00?type=processed&order=asc&limit=1000&offset=1')
    expect(adapter.fullScan).toBe(false)
    expect(adapter.nextWatermark!()).toEqual(NOW)
  })

  it('updates mode: a budget-capped run resumes from the token it stopped at', async () => {
    const { fetchImpl } = fakeApi(routes)
    const adapter = createNyLegislatureAdapter(null, { apiKey: 'k', fetchImpl, now: NOW, sleep: async () => {}, maxRequests: 2 })
    const groups = await collect(adapter.fetchChanged(new Date('2026-11-30T05:00:00Z')))
    expect(groups).toEqual([]) // feed page + A5678, then out of budget before its twin
    expect(adapter.nextWatermark!()!.toISOString()).toBe('2026-11-30T14:06:09.796Z')
  })

  it('updates mode never starts without a watermark (first load is the backfill script)', async () => {
    const { calls, fetchImpl } = fakeApi(routes)
    const adapter = createNyLegislatureAdapter(null, { apiKey: 'k', fetchImpl, now: NOW, sleep: async () => {} })
    expect(await collect(adapter.fetchChanged(null))).toEqual([])
    expect(calls).toEqual([])
    expect(adapter.nextWatermark!()).toBeNull()
  })

  it('retries a 429 after Retry-After, then succeeds', async () => {
    let first = true
    const slept: number[] = []
    const fetchImpl = (async (input: string | URL | Request) => {
      const path = new URL(String(input)).pathname
      if (first) {
        first = false
        return new Response('{"success":false,"errorCode":703}', { status: 429, headers: { 'retry-after': '2' } })
      }
      const body = path.endsWith('/bills/2025') ? listing : path.endsWith('/S1234') ? billS1234 : path.endsWith('/A5678') ? billA5678 : { success: true, result: { items: [] } }
      return new Response(JSON.stringify(body), { status: 200 })
    }) as typeof fetch
    const adapter = createNyLegislatureAdapter(null, { mode: 'full', sessions: [2025], apiKey: 'k', fetchImpl, now: NOW, sleep: async (ms) => void slept.push(ms) })
    expect(await collect(adapter.fetchChanged(null))).toHaveLength(1)
    expect(slept.some((ms) => ms >= 2000)).toBe(true)
    expect(adapter.fullScan).toBe(false) // one-session reads never prune
  })
})

describe('nyc_specific (review 5.3)', () => {
  it('the MTA alone is regional, not NYC-specific', () => {
    expect(isNycSpecific(['Relates to the metropolitan transportation authority capital program'])).toBe(false)
    expect(isNycSpecific(['Relates to the New York city transit authority'])).toBe(true)
  })
})

