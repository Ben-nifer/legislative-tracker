import { describe, expect, it } from 'vitest'
import billHr1234 from './fixtures/us-congress/bill-119-hr-1234.json'
import actionsHr1234 from './fixtures/us-congress/actions-119-hr-1234.json'
import cosponsorsHr1234 from './fixtures/us-congress/cosponsors-119-hr-1234.json'
import billS2000 from './fixtures/us-congress/bill-119-s-2000.json'
import updatedBills from './fixtures/us-congress/bills-119-updated.json'
import {
  NYC_MEMBER_IDS,
  admittedBy,
  billPageUrl,
  congressEnded,
  congressOf,
  createUsCongressAdapter,
  federalStage,
  mayHaveAdvanced,
  mentionsNyc,
  toContentItem,
  type CongressAction,
  type CongressBillDetail,
  type CongressBundle,
} from './us-congress'
import { resolveItem } from '../run'

// Fixtures follow Congress.gov API v3 JSON (LibraryOfCongress/api.congress.gov
// Documentation/BillEndpoint.md, openapi.json): { bill }, { actions, pagination },
// { cosponsors, pagination }, { bills, pagination }.
const NOW = new Date('2026-12-01T12:00:00Z')
const HR1234: CongressBundle = {
  bill: billHr1234.bill as CongressBillDetail,
  actions: actionsHr1234.actions as CongressAction[],
  cosponsors: cosponsorsHr1234.cosponsors,
  summary: null,
}

const act = (type: string, text: string, actionDate = '2025-06-01', source = 'House floor actions'): CongressAction => ({ type, text, actionDate, sourceSystem: { name: source } })
const intro = act('IntroReferral', 'Introduced in House', '2025-02-01', 'Library of Congress')
const bill = (type = 'HR', title = 'A bill', laws?: CongressBillDetail['laws']) => ({ type, title, congress: 119, laws })

describe('federal stage from the full actions list (brief §1.5): every signal', () => {
  const cases: [string, CongressAction[], string, Partial<ReturnType<typeof federalStage>>?][] = [
    ['introduced only', [intro], 'introduced'],
    ['referred to committee', [intro, act('IntroReferral', 'Referred to the Committee on Ways and Means.')], 'in_committee'],
    ['subcommittee hearings', [intro, act('Committee', 'Subcommittee Hearings Held')], 'in_committee'],
    ['ordered reported', [intro, act('Committee', 'Ordered to be Reported by Voice Vote.')], 'passed_committee'],
    ['placed on a calendar (incl. Senate Rule XIV)', [intro, act('Calendars', 'Placed on Senate Legislative Calendar under General Orders. Calendar No. 12.', '2025-06-01', 'Senate')], 'passed_committee'],
    ['passed one chamber', [intro, act('Floor', 'Passed/agreed to in House: On passage Passed by recorded vote: 230 - 190.')], 'passed_chamber', { chambersPassed: ['house'] }],
    ['passed both', [intro, act('Floor', 'Passed/agreed to in House: On passage Passed.'), act('Floor', 'Passed Senate without amendment by Yea-Nay Vote. 79 - 19.', '2025-07-01', 'Senate')], 'passed_chamber', { chambersPassed: ['house', 'senate'] }],
    ['resolving differences', [intro, act('ResolvingDifferences', 'Resolving differences -- House actions: On motion that the House agree to the Senate amendment Agreed to.')], 'passed_chamber'],
    ['presented to the President', [intro, act('President', 'Presented to President.', '2025-08-01', 'Library of Congress')], 'passed_chamber', { atExecutive: true }],
    ['became law', [intro, act('BecameLaw', 'Became Public Law No: 119-21.', '2025-08-10', 'Library of Congress')], 'enacted', { law: 'Public Law 119-21' }],
    ['vetoed', [intro, act('Veto', 'Vetoed by President.', '2025-08-10', 'Library of Congress')], 'vetoed'],
    ['pocket veto', [intro, act('Veto', 'Pocket Vetoed by President.', '2025-08-10', 'Library of Congress')], 'vetoed'],
    ['veto overridden, then law', [intro, act('Veto', 'Vetoed by President.', '2025-08-10'), act('BecameLaw', 'Became Public Law No: 119-30.', '2025-09-10')], 'enacted'],
    ['failed on the floor', [intro, act('Floor', 'On passage Failed of passage by the Yeas and Nays: 200 - 220.')], 'dead', { deadReason: 'did_not_pass' }],
  ]
  for (const [name, actions, stage, extra] of cases) {
    it(`${name} → ${stage}`, () => {
      const s = federalStage(bill(), actions, NOW)
      expect(s.stage).toBe(stage)
      if (extra) expect(s).toMatchObject(extra)
    })
  }

  it('uses laws[] even without a BecameLaw action', () => {
    expect(federalStage(bill('HR', 'x', [{ type: 'Public Law', number: '119-5' }]), [intro], NOW)).toMatchObject({ stage: 'enacted', law: 'Public Law 119-5' })
  })

  it('simple resolutions are adopted in their own chamber; concurrent ones need both', () => {
    const agreed = act('Floor', 'Resolution agreed to in Senate without amendment by Unanimous Consent.', '2025-05-01', 'Senate')
    expect(federalStage(bill('SRES'), [intro, agreed], NOW).stage).toBe('enacted')
    expect(federalStage(bill('SCONRES'), [intro, agreed], NOW).stage).toBe('passed_chamber')
  })

  it('constitutional amendments passed by both chambers are sent to the states', () => {
    const both = [intro, act('Floor', 'Passed/agreed to in House: On passage Passed.'), act('Floor', 'Passed Senate.', '2025-07-01', 'Senate')]
    expect(federalStage(bill('HJRES', 'Proposing an amendment to the Constitution of the United States relative to…'), both, NOW)).toMatchObject({ stage: 'passed_chamber', sentToStates: true })
  })

  it('marks everything not law or vetoed dead when the Congress ends (2027-01-03)', () => {
    const later = new Date('2027-01-03T18:00:00Z')
    expect(congressEnded(119, NOW)).toBe(false)
    expect(congressEnded(119, later)).toBe(true)
    expect(federalStage(bill(), [intro], later)).toMatchObject({ stage: 'dead', deadReason: 'congress_ended' })
    expect(federalStage(bill(), [intro, act('BecameLaw', 'Became Public Law No: 119-21.')], later).stage).toBe('enacted')
  })

  it('knows which Congress is sitting', () => {
    expect(congressOf(new Date('2025-01-03T18:00:00Z'))).toBe(119)
    expect(congressOf(NOW)).toBe(119)
    expect(congressOf(new Date('2027-01-02T12:00:00Z'))).toBe(119)
    expect(congressOf(new Date('2027-01-04T12:00:00Z'))).toBe(120)
  })
})

describe('admission (brief §1.7)', () => {
  it('knows the 15 NYC members: 2 Senators + NY-3, NY-5 … NY-16', () => {
    expect(NYC_MEMBER_IDS.size).toBe(15)
    expect(NYC_MEMBER_IDS.has('S000148')).toBe(true) // Schumer
    expect(NYC_MEMBER_IDS.has('G000599')).toBe(true) // NY-10
    expect(NYC_MEMBER_IDS.has('L000598')).toBe(false) // NY-1, Long Island
  })

  it('F1 + F2: a NYC member’s bill that passed the House', () => {
    expect(admittedBy(HR1234)).toEqual(['nyc_member', 'advanced'])
  })

  it('F3: another state’s bill naming the World Trade Center', () => {
    const b: CongressBundle = { bill: billS2000.bill as CongressBillDetail, actions: [], cosponsors: [], summary: null }
    expect(admittedBy(b)).toEqual(['mentions_nyc'])
    expect(mentionsNyc(null, 'Funds the 9/11 Victim Compensation Fund')).toBe(true)
  })

  it('F3 ignores bills that only mention the date or a namesake (review B4)', () => {
    expect(mentionsNyc('Post-9/11 GI Bill Improvement Act')).toBe(false)
    expect(mentionsNyc('To repeal the authorization for use of military force enacted after September 11, 2001')).toBe(false)
    expect(mentionsNyc('To rename Fort Stonewall Jackson')).toBe(false)
    expect(mentionsNyc('Stonewall National Monument Visitor Center Act')).toBe(true)
    expect(mentionsNyc(null, 'Reauthorizes the World Trade Center Health Program')).toBe(true)
    expect(mentionsNyc('Care for 9/11 first responders')).toBe(true)
    expect(mentionsNyc('Extends the September 11th Victim Compensation Fund')).toBe(true)
  })

  it('a NY cosponsorship alone never admits a bill', () => {
    const b: CongressBundle = {
      bill: { ...(billS2000.bill as CongressBillDetail), title: 'Rural Broadband Grants Act' },
      actions: [intro],
      cosponsors: [{ bioguideId: 'S000148', state: 'NY' }],
      summary: null,
    }
    expect(admittedBy(b)).toEqual([])
    expect(toContentItem(b, NOW)).toBeNull()
  })

  it('list pre-filter: chamber crossing reveals a passage', () => {
    expect(mayHaveAdvanced({ type: 'HR', latestAction: { text: 'Read twice and referred to the Committee on Finance.' } })).toBe(true)
    expect(mayHaveAdvanced({ type: 'HR', latestAction: { text: 'Referred to the House Committee on Agriculture.' } })).toBe(false)
    expect(mayHaveAdvanced({ type: 'S', latestAction: { text: 'Received in the House.' } })).toBe(true)
    expect(mayHaveAdvanced({ type: 'HRES', latestAction: { text: 'Passed/agreed to in House' } })).toBe(false) // F2 is lawmaking types only
  })
})

describe('normalization', () => {
  it('maps HR 1234 to a federal content item', () => {
    const item = toContentItem(HR1234, NOW)!
    expect(item).toMatchObject({
      externalId: '119:HR1234',
      itemType: 'bill',
      title: 'Transit Station Accessibility Act',
      url: 'https://www.congress.gov/bill/119th-congress/house-bill/1234',
      jurisdictionLevel: 'federal',
      legislatureSlug: 'us-house',
      stage: 'passed_chamber',
      introducedAt: '2025-02-11',
      lastActivityAt: '2025-09-18',
      isDead: false,
      places: [{ type: 'congressional', id: '10' }],
      people: [
        { legislatorExternalId: 'G000599', role: 'primary_sponsor' },
        { legislatorExternalId: 'M001188', role: 'sponsor' },
      ],
      metadata: { display_number: 'H.R. 1234', chambers_passed: ['house'], admitted_by: ['nyc_member', 'advanced'], policy_area: 'Transportation and Public Works', cosponsor_count: 2 },
    })
  })

  it('tags Senators’ bills statewide and leaves other states’ bills untagged', () => {
    const senator = toContentItem({ ...HR1234, bill: { ...HR1234.bill, type: 'S', sponsors: [{ bioguideId: 'S000148', state: 'NY', district: null }] } }, NOW)!
    expect(senator.places).toEqual([{ type: 'state', id: 'NY' }])
    expect(senator.legislatureSlug).toBe('us-senate')
    const other = toContentItem({ bill: billS2000.bill as CongressBillDetail, actions: [], cosponsors: [], summary: null }, NOW)!
    expect(other.places).toEqual([])
    expect(other.people).toEqual([])
  })

  it('builds Congress.gov page links for every type', () => {
    expect(billPageUrl(119, 'SJRES', '7')).toBe('https://www.congress.gov/bill/119th-congress/senate-joint-resolution/7')
    expect(billPageUrl(121, 'HRES', '3')).toBe('https://www.congress.gov/bill/121st-congress/house-resolution/3')
  })

  it('is idempotent through the runner (second run writes 0)', () => {
    const lookups = { legislatureIdBySlug: new Map([['us-house', 'h']]), legislatorIdByExternalId: new Map([['G000599', 'p1']]), topicIdByKey: new Map<string, string>() }
    const a = resolveItem(toContentItem(HR1234, NOW)!, lookups, NOW)
    const b = resolveItem(toContentItem({ ...HR1234, actions: [...HR1234.actions].reverse() }, NOW)!, lookups, NOW)
    expect(b.row.ingest_hash).toBe(a.row.ingest_hash)
    expect(a.unresolvedPeople).toBe(1)
  })
})

describe('fetching (fake API)', () => {
  function fakeApi(budgetLog: string[] = []) {
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = new URL(String(input))
      budgetLog.push(url.pathname)
      const p = url.pathname.replace('/v3', '')
      const body: Record<string, unknown> =
        p === '/bill/119' ? updatedBills
        : p === '/bill/119/hr/1234' ? billHr1234
        : p === '/bill/119/hr/1234/actions' ? actionsHr1234
        : p === '/bill/119/hr/1234/cosponsors' ? cosponsorsHr1234
        : p === '/bill/119/hr/1234/summaries' ? { summaries: [{ actionDate: '2025-02-11', text: '<p>Requires <b>accessible</b> transit stations.</p>', updateDate: '2025-03-01' }] }
        : p === '/bill/119/s/2000' ? billS2000
        : p === '/bill/119/s/2000/actions' ? { actions: [], pagination: { count: 0 } }
        : p === '/member/G000599/sponsored-legislation' ? { sponsoredLegislation: [{ congress: 119, number: '1234', type: 'HR', title: 'Transit Station Accessibility Act' }, { congress: 118, number: '55', type: 'HR' }], pagination: { count: 2 } }
        : p.startsWith('/member/') ? { sponsoredLegislation: [], pagination: { count: 0 } }
        : p === '/summaries/119' ? { summaries: [], pagination: { count: 0 } }
        : null!
      if (!body) return new Response('{}', { status: 404 })
      return new Response(JSON.stringify(body), { status: 200 })
    }) as typeof fetch
    return fetchImpl
  }
  const collect = async (gen: AsyncIterable<CongressBundle>) => {
    const out: CongressBundle[] = []
    for await (const b of gen) out.push(b)
    return out
  }

  it('does nothing without a key', async () => {
    const log: string[] = []
    const adapter = createUsCongressAdapter(null, { apiKey: '', fetchImpl: fakeApi(log), now: NOW, sleep: async () => {} })
    expect(await collect(adapter.fetchChanged(new Date('2025-11-30T00:00:00Z')))).toEqual([])
    expect(log).toEqual([])
    expect(adapter.nextWatermark!()).toBeNull()
  })

  it('updates mode: fetches detail only for bills that may qualify, then admits exactly', async () => {
    const log: string[] = []
    const adapter = createUsCongressAdapter(null, { apiKey: 'k', fetchImpl: fakeApi(log), now: NOW, sleep: async () => {} })
    const bundles = await collect(adapter.fetchChanged(new Date('2025-11-30T00:00:00Z')))
    expect(bundles.map((b) => `${b.bill.type}${b.bill.number}`)).toEqual(['HR1234', 'S2000'])
    expect(log).not.toContain('/v3/bill/119/hr/999') // a non-NYC bill that never moved: no detail request
    expect(bundles[0].summary).toBe('Requires accessible transit stations.')
    expect(bundles.map((b) => toContentItem(b, NOW)?.externalId)).toEqual(['119:HR1234', '119:S2000'])
    expect(adapter.nextWatermark!()).toEqual(NOW)
    expect(adapter.fullScan).toBe(false)
  })

  it('a budget-capped run resumes from the bill it stopped at', async () => {
    const adapter = createUsCongressAdapter(null, { apiKey: 'k', fetchImpl: fakeApi(), now: NOW, sleep: async () => {}, maxRequests: 19 })
    const bundles = await collect(adapter.fetchChanged(new Date('2025-11-30T00:00:00Z')))
    // 15 member lists + summaries + bill list = 17; HR1234 detail + actions = 19, then out of budget
    expect(bundles).toEqual([])
    expect(adapter.nextWatermark!()!.toISOString()).toBe('2025-11-30T08:05:22.000Z')
  })
})
