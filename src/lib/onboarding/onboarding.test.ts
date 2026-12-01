import { describe, expect, it } from 'vitest'
import {
  MAX_GUEST_CONTEXT_BYTES,
  emptyGuestContext,
  isEmptyGuestContext,
  parseGuestContext,
  serializeGuestContext,
  type GuestContext,
} from './guest'
import { parsePendingAction, readSessionId, safeRedirectPath, serializePendingAction } from './session'
import { pickUsername, usernameBase, displayNameFor } from './username'
import { addressLabel, districtsToPlaces } from './data/address'
import { coverageFromRows } from './data/coverage'
import { BILLS_COMING_SOON, VACANT_SEAT_TEXT, buildRepresentatives, type RepLegislator } from './data/representatives'

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

describe('guest context cookie', () => {
  const ctx: GuestContext = {
    v: 1,
    places: [{ type: 'council_district', id: '39' }, { type: 'neighborhood', id: 'BK0602' }],
    jurisdictions: [{ type: 'city', id: 'nyc' }],
    legislatorIds: [uuid(1)],
    topicIds: [uuid(2)],
    interests: [{ phrase: 'high speed rail', display: 'High-speed rail' }],
  }

  it('round-trips through the cookie value', () => {
    expect(parseGuestContext(serializeGuestContext(ctx))).toEqual(ctx)
  })

  it('reads missing, malformed or other-version cookies as no context', () => {
    expect(parseGuestContext(undefined)).toBeNull()
    expect(parseGuestContext('not json')).toBeNull()
    expect(parseGuestContext(encodeURIComponent(JSON.stringify({ ...ctx, v: 2 })))).toBeNull()
    expect(parseGuestContext(encodeURIComponent(JSON.stringify({ ...ctx, legislatorIds: ['nope'] })))).toBeNull()
  })

  it('has no field for an address, and drops unknown keys', () => {
    const raw = encodeURIComponent(JSON.stringify({ ...ctx, address: '200 5th Ave', lat: 40.6 }))
    const parsed = parseGuestContext(raw)!
    expect(parsed).toEqual(ctx)
    expect(JSON.stringify(parsed)).not.toContain('5th Ave')
  })

  it('rejects place types the user tables do not accept', () => {
    const bad = { ...ctx, places: [{ type: 'borough', id: 'BK' }] }
    expect(parseGuestContext(encodeURIComponent(JSON.stringify(bad)))).toBeNull()
  })

  it('stays under the size cap at its limits', () => {
    const full: GuestContext = {
      v: 1,
      places: districtsToPlaces({
        councilDistrict: '39',
        stateSenateDistrict: '26',
        assemblyDistrict: '52',
        congressionalDistrict: '10',
        ntaCode: 'BK0602',
        borough: 'BK',
        communityDistrict: '306',
      }),
      jurisdictions: [
        { type: 'city', id: 'nyc' },
        { type: 'state', id: 'NY' },
        { type: 'federal', id: 'us' },
        { type: 'neighborhood', id: 'BK0602' },
        { type: 'neighborhood', id: 'BK0601' },
        { type: 'neighborhood', id: 'BK0702' },
      ],
      legislatorIds: Array.from({ length: 12 }, (_, i) => uuid(i)),
      topicIds: Array.from({ length: 15 }, (_, i) => uuid(100 + i)),
      interests: Array.from({ length: 10 }, (_, i) => ({ phrase: `affordable housing ${i}`, display: `Affordable housing ${i}` })),
    }
    expect(serializeGuestContext(full).length).toBeLessThanOrEqual(MAX_GUEST_CONTEXT_BYTES)
  })

  it('knows when nothing is selected', () => {
    expect(isEmptyGuestContext(emptyGuestContext())).toBe(true)
    expect(isEmptyGuestContext(ctx)).toBe(false)
  })
})

describe('session cookies', () => {
  it('accepts only well-formed session IDs', () => {
    expect(readSessionId('0123456789abcdef0123456789abcdef')).toBe('0123456789abcdef0123456789abcdef')
    expect(readSessionId('short')).toBeNull()
    expect(readSessionId('has spaces in it ok ok ok')).toBeNull()
  })

  it('round-trips a pending stance and rejects unknown actions', () => {
    const pending = { action: 'stance' as const, legislationId: uuid(5), stance: 'support' as const }
    expect(parsePendingAction(serializePendingAction(pending))).toEqual(pending)
    expect(parsePendingAction(encodeURIComponent(JSON.stringify({ action: 'comment', body: 'hi' })))).toBeNull()
  })

  it('only redirects within the site', () => {
    expect(safeRedirectPath('/legislation/int-1-2026')).toBe('/legislation/int-1-2026')
    expect(safeRedirectPath('//evil.example')).toBe('/')
    expect(safeRedirectPath('/\\evil.example')).toBe('/')
    expect(safeRedirectPath('@evil.example')).toBe('/')
    expect(safeRedirectPath(null)).toBe('/')
  })
})

describe('generated usernames', () => {
  it('slugifies the Google name, falling back to the email', () => {
    expect(usernameBase('José García', 'x@y.com')).toBe('josegarcia')
    expect(usernameBase(null, 'jane.doe+news@example.com')).toBe('janedoe')
    expect(usernameBase('  ', 'Al@example.com')).toBe('user')
    expect(usernameBase('A Very Long Name That Keeps Going', null)).toBe('averylongnamethatkee')
  })

  it('only uses characters the profile editor allows', () => {
    expect(usernameBase('O’Brien-Smith 3rd', null)).toMatch(/^[a-z0-9_]{3,30}$/)
  })

  it('adds the lowest free number when taken', () => {
    expect(pickUsername('jane', new Set())).toBe('jane')
    expect(pickUsername('jane', new Set(['jane', 'jane2', 'janet']))).toBe('jane3')
  })

  it('takes a display name from the profile name or email', () => {
    expect(displayNameFor('Jane Doe', 'j@x.com')).toBe('Jane Doe')
    expect(displayNameFor(undefined, 'jdoe@x.com')).toBe('jdoe')
  })
})

describe('address resolution', () => {
  it('maps districts to place IDs and drops absent ones', () => {
    expect(
      districtsToPlaces({
        councilDistrict: '39',
        stateSenateDistrict: null,
        assemblyDistrict: '52',
        congressionalDistrict: '10',
        ntaCode: null,
        borough: 'BK',
        communityDistrict: null,
      })
    ).toEqual([
      { type: 'city', id: 'nyc' },
      { type: 'state', id: 'NY' },
      { type: 'council_district', id: '39' },
      { type: 'assembly', id: '52' },
      { type: 'congressional', id: '10' },
    ])
  })

  it('labels the confirmation chip', () => {
    expect(addressLabel('39', 'Park Slope')).toBe('Council District 39 · Park Slope')
    expect(addressLabel('3', null)).toBe('Council District 3')
  })
})

describe('coverage registry', () => {
  it('defaults missing levels to not live', () => {
    expect(coverageFromRows([{ level: 'city', live: true }, { level: 'bogus', live: true }])).toEqual({
      federal: false,
      state: false,
      city: true,
      neighborhood: false,
    })
  })
})

describe('representatives', () => {
  let n = 0
  const rep = (name: string, district: string | null = null): RepLegislator => ({
    id: uuid(++n),
    fullName: name,
    slug: name.toLowerCase().replace(/ /g, '-'),
    title: null,
    district,
    photoUrl: null,
    party: 'Democrat',
  })
  const places = [
    { type: 'council_district' as const, id: '39' },
    { type: 'state_senate' as const, id: '26' },
    { type: 'assembly' as const, id: '52' },
    { type: 'congressional' as const, id: '10' },
  ]
  const city = { councilMember: rep('Shahana Hanif', '39'), mayor: rep('Zohran Mamdani') }
  const noState = {
    senators: [],
    representative: null,
    stateSenator: null,
    assemblyMember: null,
    seededBodies: new Set<string>(),
    coverage: { federal: false, state: false },
  }
  const seeded = {
    senators: [rep('Charles E. Schumer'), rep('Kirsten E. Gillibrand')],
    representative: rep('Daniel S. Goldman', '10'),
    stateSenator: rep('Andrew Gounardes', '26'),
    assemblyMember: rep('Jo Anne Simon', '52'),
    seededBodies: new Set(['us-senate', 'us-house', 'ny-senate', 'ny-assembly', 'nyc-council']),
  }

  it('before the roster is seeded: state and federal offices are "Coming soon"', () => {
    const cards = buildRepresentatives(places, { ...noState, ...city })
    expect(cards.map((c) => [c.office, c.districtLabel, c.comingSoon])).toEqual([
      ['U.S. Senator', 'New York', true],
      ['U.S. Senator', 'New York', true],
      ['U.S. Representative', 'Congressional District 10', true],
      ['State Senator', 'State Senate District 26', true],
      ['Assembly Member', 'Assembly District 52', true],
      ['Council Member', 'Council District 39', false],
      ['Mayor', 'New York City', false],
    ])
    expect(cards[5].legislator?.fullName).toBe('Shahana Hanif')
  })

  it('A1 bar: 7 real representatives, federal to local, Senators by last name, followable before content (M2)', () => {
    const cards = buildRepresentatives(places, { ...seeded, ...city, coverage: { federal: false, state: false } })
    expect(cards.map((c) => [c.office, c.legislator?.fullName, c.note])).toEqual([
      ['U.S. Senator', 'Kirsten E. Gillibrand', BILLS_COMING_SOON],
      ['U.S. Senator', 'Charles E. Schumer', BILLS_COMING_SOON],
      ['U.S. Representative', 'Daniel S. Goldman', BILLS_COMING_SOON],
      ['State Senator', 'Andrew Gounardes', BILLS_COMING_SOON],
      ['Assembly Member', 'Jo Anne Simon', BILLS_COMING_SOON],
      ['Council Member', 'Shahana Hanif', null],
      ['Mayor', 'Zohran Mamdani', null],
    ])
    expect(cards.every((c) => !c.comingSoon && !c.vacant && c.legislator)).toBe(true)
    expect(cards.map((c) => c.legislator?.party)).toEqual(Array(7).fill('Democrat'))
  })

  it('drops "Bills coming soon" once a level is live', () => {
    const cards = buildRepresentatives(places, { ...seeded, ...city, coverage: { federal: true, state: false } })
    expect(cards.map((c) => c.note)).toEqual([null, null, null, BILLS_COMING_SOON, BILLS_COMING_SOON, null, null])
  })

  it('shows a vacant seat (SD 12) with the vacancy text, never "Coming soon"', () => {
    const cards = buildRepresentatives(
      places.map((p) => (p.type === 'state_senate' ? { ...p, id: '12' } : p)),
      { ...seeded, ...city, stateSenator: null, coverage: { federal: false, state: false } }
    )
    expect(cards[3]).toMatchObject({
      office: 'State Senator',
      districtLabel: 'State Senate District 12',
      legislator: null,
      vacant: true,
      comingSoon: false,
      note: VACANT_SEAT_TEXT,
    })
  })

  it('is empty without a resolved NYC address', () => {
    expect(buildRepresentatives([], { ...noState, councilMember: null, mayor: null })).toEqual([])
  })
})
