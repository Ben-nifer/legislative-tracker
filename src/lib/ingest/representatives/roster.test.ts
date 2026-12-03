import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import snapshotJson from './ny-roster.json'
import {
  KNOWN_VACANCIES,
  NYC_DISTRICTS,
  districtLabel,
  lastName,
  memberSlug,
  nyTermEnd,
  nycCoverage,
  parseCongressPerson,
  parseOpenStatesPerson,
  partyLabel,
  ymd,
  type RosterMember,
} from './roster'
import { migration028, migration029, type RosterSnapshot } from './sql'

const snapshot = snapshotJson as RosterSnapshot
const members = snapshot.members as RosterMember[]
const MIGRATIONS = join(__dirname, '../../../../supabase/migrations')

describe('roster snapshot (A1 bar: every NYC district → exactly one current member)', () => {
  it('has the expected body sizes', () => {
    const count = (body: string) => members.filter((m) => m.body === body).length
    expect(count('us-senate')).toBe(2)
    expect(count('us-house')).toBe(26)
    expect(count('ny-senate')).toBe(62) // 63 seats, SD 12 vacant
    expect(count('ny-assembly')).toBe(150)
  })

  it('covers 100% of NYC districts, allowing only known vacancies', () => {
    const reports = nycCoverage(members, snapshot.asOf)
    expect(reports.map((r) => [r.body, r.districts])).toEqual([
      ['us-house', 13],
      ['ny-senate', 28],
      ['ny-assembly', 65],
    ])
    for (const r of reports) {
      expect(r.duplicates).toEqual([])
      expect(r.unknownVacancies).toEqual([])
      expect(r.covered + r.vacant.length).toBe(r.districts)
    }
    const filled = reports.reduce((n, r) => n + r.covered, 0)
    expect(filled).toBe(13 + 28 + 65 - 1) // SD 12
    expect(reports.find((r) => r.body === 'ny-senate')!.vacant).toEqual(['12'])
  })

  it('flags a new, unexplained vacancy', () => {
    const without = members.filter((m) => !(m.body === 'ny-assembly' && m.district === '74'))
    const assembly = nycCoverage(without, snapshot.asOf).find((r) => r.body === 'ny-assembly')!
    expect(assembly.unknownVacancies).toEqual(['74'])
  })

  it('every known vacancy is a real NYC district with no member', () => {
    for (const v of KNOWN_VACANCIES) {
      expect(NYC_DISTRICTS[v.body as keyof typeof NYC_DISTRICTS]).toContain(v.district)
      expect(members.some((m) => m.body === v.body && m.district === v.district)).toBe(false)
    }
  })

  it('has unique, body-suffixed slugs (no collision with council slugs)', () => {
    const slugs = members.map((m) => m.slug)
    expect(new Set(slugs).size).toBe(slugs.length)
    for (const m of members) expect(m.slug.endsWith(`-${m.body}`)).toBe(true)
  })

  it('stores titles, party nouns and term ends per the brief', () => {
    const titles = new Set(members.map((m) => `${m.body}:${m.title}`))
    expect([...titles].sort()).toEqual([
      'ny-assembly:Assembly Member',
      'ny-senate:State Senator',
      'us-house:U.S. Representative',
      'us-senate:U.S. Senator',
    ])
    for (const m of members) {
      expect(m.party === null || !m.party.includes('/')).toBe(true)
      expect(m.termEnd >= snapshot.asOf).toBe(true)
      expect(m.termStart <= snapshot.asOf).toBe(true)
      if (m.body.startsWith('ny-')) expect(m.termEnd).toBe('2026-12-31')
      if (m.body === 'us-house') expect(m.termEnd).toBe('2027-01-03')
      expect(m.district === null).toBe(m.body === 'us-senate')
      if (m.district) expect(m.district).toMatch(/^[1-9]\d*$/)
    }
    expect(new Set(members.map((m) => m.party))).toEqual(new Set(['Democrat', 'Republican']))
    expect(members.filter((m) => m.bioguideId).length).toBe(28)
    expect(members.filter((m) => m.openstatesId).length).toBe(212)
  })
})

describe('migrations 028/029 are generated from the snapshot', () => {
  it('match the committed files (re-run scripts/seed-representatives.ts after roster changes)', () => {
    expect(readFileSync(join(MIGRATIONS, '028_state_federal_representatives.sql'), 'utf8')).toBe(migration028(snapshot))
    expect(readFileSync(join(MIGRATIONS, '029_state_federal_sources.sql'), 'utf8')).toBe(migration029(snapshot))
  })

  it('creates both sources disabled and never re-enables them', () => {
    const sql = migration029(snapshot)
    expect(sql).toMatch(/\('ny-legislature', '[^']*', 'legislature', false,/)
    expect(sql).toMatch(/\('us-congress', '[^']*', 'legislature', false,/)
    expect(sql).toContain('on conflict (slug) do nothing')
  })

  it('switches state and federal on at 50 live items, city and neighborhood at 1 (brief R1)', () => {
    const sql = migration029(snapshot)
    expect(sql).toContain('create or replace function coverage_levels()')
    expect(sql).toContain("case when l.level in ('state', 'federal') then 50 else 1 end")
  })

  it('maps NY people by OpenStates person ID (never by seat) and Congress by bioguide ID', () => {
    const sql = migration029(snapshot)
    expect(sql).toContain("('ocd-person/638d1d66-ccbe-4107-b7fb-f3d22cb2ec9c', 'liz-krueger-ny-senate')")
    expect(sql).not.toMatch(/\('(senate|assembly):\d+', /)
    expect(sql).toContain("e.external_id ~ '^(senate|assembly):'") // removes seat keys if any exist
    expect(sql).toContain("('S000148', 'charles-e-schumer-us-senate')")
  })

  it('escapes quotes in names', () => {
    const quoted: RosterSnapshot = {
      ...snapshot,
      members: [{ ...members[0], fullName: "Pat O'Hara", slug: memberSlug("Pat O'Hara", 'us-senate') }],
    }
    expect(migration028(quoted)).toContain("'Pat O''Hara', 'pat-ohara-us-senate'")
  })
})

describe('roster parsing', () => {
  const asOf = '2026-12-01'

  it('reads an OpenStates person: current role, party noun, official page, continuous term', () => {
    const m = parseOpenStatesPerson(
      {
        id: 'ocd-person/00000000-0000-0000-0000-000000000001',
        name: 'Jane Q. Doe',
        email: 'doe@nysenate.gov',
        image: 'https://www.nysenate.gov/sites/default/files/doe.jpg',
        party: [{ name: 'Democratic/Working Families' }],
        roles: [
          { type: 'lower', district: '40', start_date: '2015-01-01', end_date: '2018-12-31', jurisdiction: 'ocd-jurisdiction/country:us/state:ny/government' },
          { type: 'upper', district: '059', start_date: '2019-01-01', end_date: '2022-12-31', jurisdiction: 'ocd-jurisdiction/country:us/state:ny/government' },
          { type: 'upper', district: '59', start_date: '2023-01-01', jurisdiction: 'ocd-jurisdiction/country:us/state:ny/government' },
        ],
        links: [{ url: 'https://www.nysenate.gov/senators/jane-q-doe' }, { url: 'https://example.com/campaign' }],
      },
      asOf
    )
    expect(m).toMatchObject({
      body: 'ny-senate',
      title: 'State Senator',
      district: '59',
      party: 'Democrat',
      slug: 'jane-q-doe-ny-senate',
      websiteUrl: 'https://www.nysenate.gov/senators/jane-q-doe',
      termStart: '2019-01-01',
      termEnd: '2026-12-31',
    })
  })

  it('skips people with no current role (retired, or a role that ended)', () => {
    expect(
      parseOpenStatesPerson({ name: 'Gone', roles: [{ type: 'upper', district: '12', start_date: '2019-03-04', end_date: '2026-08-07' }] }, asOf)
    ).toBeNull()
  })

  it('reads a congress-legislators person in New York only', () => {
    const person = {
      id: { bioguide: 'A000001' },
      name: { official_full: 'Alex B. Example' },
      terms: [
        { type: 'rep' as const, start: '2023-01-03', end: '2025-01-03', state: 'NY', district: 10, party: 'Democrat' },
        { type: 'rep' as const, start: '2025-01-03', end: '2027-01-03', state: 'NY', district: 10, party: 'Democrat', url: 'https://example.house.gov' },
      ],
    }
    expect(parseCongressPerson(person, asOf)).toMatchObject({
      body: 'us-house',
      district: '10',
      termStart: '2023-01-03',
      termEnd: '2027-01-03',
      photoUrl: 'https://unitedstates.github.io/images/congress/450x550/A000001.jpg',
    })
    expect(parseCongressPerson({ ...person, terms: person.terms.map((t) => ({ ...t, state: 'NJ' })) }, asOf)).toBeNull()
  })

  it('handles YAML dates as Date objects or strings', () => {
    expect(ymd(new Date('2013-01-01T00:00:00Z'))).toBe('2013-01-01')
    expect(ymd('2013-01-01')).toBe('2013-01-01')
    expect(ymd(20130101)).toBeNull()
  })

  it('labels, party nouns, last names and NY term ends', () => {
    expect(partyLabel('Republican/Conservative/Independence')).toBe('Republican')
    expect(partyLabel('Working Families')).toBe('Working Families')
    expect(partyLabel('')).toBeNull()
    expect(districtLabel('us-house', '10')).toBe('Congressional District 10')
    expect(districtLabel('ny-senate', '59')).toBe('State Senate District 59')
    expect(districtLabel('ny-assembly', '74')).toBe('Assembly District 74')
    expect(districtLabel('us-senate', null)).toBe('New York')
    expect(lastName('Charles E. Schumer')).toBe('Schumer')
    expect(lastName('John W. Mannion Jr.')).toBe('Mannion')
    expect(nyTermEnd('2026-12-01')).toBe('2026-12-31')
    expect(nyTermEnd('2027-01-02')).toBe('2028-12-31')
  })
})
