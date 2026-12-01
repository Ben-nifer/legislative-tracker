// State and federal representatives (sprint 2026-12 A1, gov-expert-brief §2).
// Pure parsing of the two public rosters into one shape; scripts/seed-representatives.ts
// reads the YAML files and writes the snapshot + migrations 028/029 from it.
//
//   NY Legislature: openstates/people data/ny/legislature/*.yml (CC0)
//   NY in Congress: unitedstates/congress-legislators legislators-current.yaml (CC0)

export type Body = 'us-senate' | 'us-house' | 'ny-senate' | 'ny-assembly'

export interface Legislature {
  slug: Body
  name: string
  jurisdiction: string
  level: 'state' | 'federal'
  apiBaseUrl: string
  title: string // office title on rep cards (brief §2.1)
}

export const LEGISLATURES: Record<Body, Legislature> = {
  'us-senate': {
    slug: 'us-senate',
    name: 'U.S. Senate',
    jurisdiction: 'United States',
    level: 'federal',
    apiBaseUrl: 'https://api.congress.gov/v3',
    title: 'U.S. Senator',
  },
  'us-house': {
    slug: 'us-house',
    name: 'U.S. House of Representatives',
    jurisdiction: 'United States',
    level: 'federal',
    apiBaseUrl: 'https://api.congress.gov/v3',
    title: 'U.S. Representative',
  },
  'ny-senate': {
    slug: 'ny-senate',
    name: 'New York State Senate',
    jurisdiction: 'New York State',
    level: 'state',
    apiBaseUrl: 'https://legislation.nysenate.gov/api/3',
    title: 'State Senator',
  },
  'ny-assembly': {
    slug: 'ny-assembly',
    name: 'New York State Assembly',
    jurisdiction: 'New York State',
    level: 'state',
    apiBaseUrl: 'https://legislation.nysenate.gov/api/3',
    title: 'Assembly Member',
  },
}

export const BODIES = Object.keys(LEGISLATURES) as Body[]

export interface RosterMember {
  body: Body
  fullName: string
  slug: string
  title: string
  district: string | null // plain number ("10"); null for U.S. Senators
  party: string | null // one noun, first-listed ballot line (brief §2.2)
  photoUrl: string | null
  websiteUrl: string | null
  email: string | null
  termStart: string // YYYY-MM-DD, start of the current continuous service in this seat
  termEnd: string // YYYY-MM-DD, end of the current term
  openstatesId: string | null // ocd-person/…
  bioguideId: string | null
}

// Seat → place key, as resolved addresses carry them (user_places)
export const PLACE_TYPE: Record<Exclude<Body, 'us-senate'>, 'congressional' | 'state_senate' | 'assembly'> = {
  'us-house': 'congressional',
  'ny-senate': 'state_senate',
  'ny-assembly': 'assembly',
}

// Districts touching NYC (brief §2.3, maps in force for 2026). Derived by the
// Government Expert from the roster + map knowledge; the seed script also
// reports which members have a district office at an NYC ZIP (isNycZip).
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => String(from + i))
export const NYC_DISTRICTS: Record<keyof typeof PLACE_TYPE, string[]> = {
  'us-house': ['3', ...range(5, 16)], // 13
  'ny-senate': [...range(10, 34), '36', '47', '59'], // 28
  'ny-assembly': range(23, 87), // 65
}

// Seats the roster shows empty, checked by hand (brief §2.4, R3). The coverage
// test allows these and fails on any other gap, so a new vacancy is noticed.
export const KNOWN_VACANCIES: { body: Body; district: string; since: string; note: string }[] = [
  {
    body: 'ny-senate',
    district: '12',
    since: '2026-08-07',
    note: 'OpenStates ends Michael Gianaris’s role 2026-08-07; news reports say he retires at the end of 2026. Product owner to confirm against nysenate.gov.',
  },
]

// District labels on rep cards and place names (brief §2.1)
export function districtLabel(body: Body, district: string | null): string {
  switch (body) {
    case 'us-senate':
      return 'New York'
    case 'us-house':
      return `Congressional District ${district}`
    case 'ny-senate':
      return `State Senate District ${district}`
    case 'ny-assembly':
      return `Assembly District ${district}`
  }
}

// ---------------------------------------------------------------------------
// Party (brief §2.2): one noun, the first-listed ballot line
// ---------------------------------------------------------------------------

const PARTY_NOUNS: Record<string, string> = {
  democratic: 'Democrat',
  democrat: 'Democrat',
  republican: 'Republican',
  'working families': 'Working Families',
  conservative: 'Conservative',
  independent: 'Independent',
  independence: 'Independence',
}

export function partyLabel(raw: string | null | undefined): string | null {
  const first = raw?.split('/')[0]?.trim()
  if (!first) return null
  return PARTY_NOUNS[first.toLowerCase()] ?? first
}

// ---------------------------------------------------------------------------
// Slugs: name + body, so they never collide with council members (the Legistar
// sync upserts on slug) or with each other
// ---------------------------------------------------------------------------

export function nameSlug(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’.]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

export const memberSlug = (name: string, body: Body) => `${nameSlug(name)}-${body}`

// Last name for "same office, alphabetical by last name" (brief §2.1)
const SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv'])
export function lastName(fullName: string): string {
  const words = fullName.replace(/,/g, ' ').split(/\s+/).filter(Boolean)
  while (words.length > 1 && SUFFIXES.has(words[words.length - 1].toLowerCase().replace(/\./g, ''))) words.pop()
  return words[words.length - 1] ?? fullName
}

// ---------------------------------------------------------------------------
// NY Legislature terms: two years, ending Dec 31 of an even year (NY Const. art. III §2)
// ---------------------------------------------------------------------------

export function nyTermEnd(asOf: string): string {
  const year = Number(asOf.slice(0, 4))
  return `${year % 2 === 0 ? year : year + 1}-12-31`
}

// YAML dates may arrive as Date objects (default schema) or strings (core schema)
export function ymd(value: unknown): string | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10)
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10)
  return null
}

const httpsOrNull = (url: unknown): string | null =>
  typeof url === 'string' && /^https:\/\/[^\s"'<>]+$/.test(url.trim()) ? url.trim() : null

// ---------------------------------------------------------------------------
// OpenStates person YAML
// ---------------------------------------------------------------------------

interface OpenStatesRole {
  type?: string
  district?: string | number
  start_date?: unknown
  end_date?: unknown
  jurisdiction?: string
}

export interface OpenStatesPerson {
  id?: string
  name?: string
  email?: string
  image?: string
  party?: { name?: string; start_date?: unknown; end_date?: unknown }[]
  roles?: OpenStatesRole[]
  links?: { url?: string }[]
}

function isCurrent(r: { start_date?: unknown; end_date?: unknown }, asOf: string): boolean {
  const start = ymd(r.start_date)
  const end = ymd(r.end_date)
  return (!start || start <= asOf) && (!end || end >= asOf)
}

// The member's official page: nysenate.gov/senators/… or nyassembly.gov/mem/…
function officialPage(links: OpenStatesPerson['links'], body: Body): string | null {
  const urls = (links ?? []).map((l) => httpsOrNull(l.url)).filter((u): u is string => !!u)
  const pattern = body === 'ny-senate' ? /^https:\/\/www\.nysenate\.gov\/senators\/[^/]+\/?$/ : /^https:\/\/nyassembly\.gov\/mem\/[^/?#]+\/?$/
  return urls.find((u) => pattern.test(u)) ?? null
}

export function parseOpenStatesPerson(p: OpenStatesPerson, asOf: string): RosterMember | null {
  const role = (p.roles ?? []).find(
    (r) => (r.type === 'upper' || r.type === 'lower') && r.jurisdiction?.includes('state:ny') !== false && isCurrent(r, asOf)
  )
  if (!role || !p.name || role.district == null) return null
  const body: Body = role.type === 'upper' ? 'ny-senate' : 'ny-assembly'
  const district = String(Number(role.district))
  if (district === 'NaN') return null

  // Continuous service in this seat: walk back through adjacent roles for the same seat
  const sameSeat = (p.roles ?? [])
    .filter((r) => r.type === role.type && String(Number(r.district)) === district && ymd(r.start_date))
    .sort((a, b) => ymd(a.start_date)!.localeCompare(ymd(b.start_date)!))
  // The earliest role in an unbroken run that reaches today
  let run = sameSeat.findIndex((r) => isCurrent(r, asOf))
  const gapDays = (end: unknown, start: unknown) => (Date.parse(ymd(start)!) - Date.parse(ymd(end) ?? '0000-01-01')) / 86_400_000
  while (run > 0 && gapDays(sameSeat[run - 1].end_date, sameSeat[run].start_date) <= 31) run--
  const termStart = ymd(sameSeat[run]?.start_date) ?? ymd(role.start_date) ?? asOf

  const party = (p.party ?? []).find((x) => isCurrent(x, asOf))?.name ?? p.party?.[0]?.name
  return {
    body,
    fullName: p.name.trim(),
    slug: memberSlug(p.name, body),
    title: LEGISLATURES[body].title,
    district,
    party: partyLabel(party),
    photoUrl: httpsOrNull(p.image),
    websiteUrl: officialPage(p.links, body),
    email: typeof p.email === 'string' && /^[^\s@]+@[^\s@]+$/.test(p.email) ? p.email : null,
    termStart,
    termEnd: ymd(role.end_date) ?? nyTermEnd(asOf),
    openstatesId: typeof p.id === 'string' && p.id.startsWith('ocd-person/') ? p.id : null,
    bioguideId: null,
  }
}

// ---------------------------------------------------------------------------
// congress-legislators YAML
// ---------------------------------------------------------------------------

interface CongressTerm {
  type?: 'sen' | 'rep'
  start?: unknown
  end?: unknown
  state?: string
  district?: number
  party?: string
  url?: string
}

export interface CongressPerson {
  id?: { bioguide?: string }
  name?: { official_full?: string; first?: string; last?: string }
  terms?: CongressTerm[]
}

export const congressPhotoUrl = (bioguide: string) =>
  `https://unitedstates.github.io/images/congress/450x550/${bioguide}.jpg`

export function parseCongressPerson(p: CongressPerson, asOf: string): RosterMember | null {
  const term = (p.terms ?? []).find((t) => {
    const start = ymd(t.start)
    const end = ymd(t.end)
    return t.state === 'NY' && !!start && !!end && start <= asOf && end >= asOf
  })
  const bioguide = p.id?.bioguide
  const name = p.name?.official_full ?? [p.name?.first, p.name?.last].filter(Boolean).join(' ')
  if (!term || !bioguide || !/^[A-Z]\d{6}$/.test(bioguide) || !name) return null
  const body: Body = term.type === 'sen' ? 'us-senate' : 'us-house'
  if (body === 'us-house' && !term.district) return null

  // Continuous service in this seat (consecutive terms with the same district)
  const seat = (t: CongressTerm) => `${t.type}:${t.state}:${t.type === 'rep' ? t.district : ''}`
  const terms = p.terms ?? []
  let i = terms.indexOf(term)
  while (i > 0 && seat(terms[i - 1]) === seat(term) && ymd(terms[i - 1].end) === ymd(terms[i].start)) i--

  return {
    body,
    fullName: name.trim(),
    slug: memberSlug(name, body),
    title: LEGISLATURES[body].title,
    district: body === 'us-house' ? String(term.district) : null,
    party: partyLabel(term.party),
    photoUrl: congressPhotoUrl(bioguide),
    websiteUrl: httpsOrNull(term.url),
    email: null,
    termStart: ymd(terms[i].start)!,
    termEnd: ymd(term.end)!,
    openstatesId: null,
    bioguideId: bioguide,
  }
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

const BODY_ORDER: Body[] = ['us-senate', 'us-house', 'ny-senate', 'ny-assembly']

export function sortRoster(members: RosterMember[]): RosterMember[] {
  return [...members].sort(
    (a, b) =>
      BODY_ORDER.indexOf(a.body) - BODY_ORDER.indexOf(b.body) ||
      Number(a.district ?? 0) - Number(b.district ?? 0) ||
      lastName(a.fullName).localeCompare(lastName(b.fullName)) ||
      a.slug.localeCompare(b.slug)
  )
}

export interface CoverageReport {
  body: keyof typeof PLACE_TYPE
  districts: number
  covered: number // exactly one current member
  vacant: string[] // no member (known or not)
  unknownVacancies: string[]
  duplicates: string[] // more than one member: always an error
}

// Every NYC district resolves to exactly one current member, or a known vacancy
export function nycCoverage(members: RosterMember[], asOf: string): CoverageReport[] {
  return (Object.keys(NYC_DISTRICTS) as (keyof typeof PLACE_TYPE)[]).map((body) => {
    const current = members.filter((m) => m.body === body && m.termStart <= asOf && m.termEnd >= asOf)
    const report: CoverageReport = { body, districts: 0, covered: 0, vacant: [], unknownVacancies: [], duplicates: [] }
    for (const d of NYC_DISTRICTS[body]) {
      report.districts++
      const holders = current.filter((m) => m.district === d)
      if (holders.length === 1) report.covered++
      else if (holders.length > 1) report.duplicates.push(d)
      else {
        report.vacant.push(d)
        if (!KNOWN_VACANCIES.some((v) => v.body === body && v.district === d)) report.unknownVacancies.push(d)
      }
    }
    return report
  })
}

// NYC ZIP prefixes: 100–104 (Manhattan, Bronx), 110–114 and 116 (Queens, Brooklyn, SI)
export function isNycZip(zip: string): boolean {
  return /^(10[0-4]|11[0-4]|116)\d{2}$/.test(zip)
}
