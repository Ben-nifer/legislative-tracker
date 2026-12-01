import type { SupabaseClient } from '@supabase/supabase-js'
import type { GuestPlace } from '../guest'
import { getCoverage, type Coverage } from './coverage'

// getRepresentatives (onboarding-build-planv1.1.md §4.4; sprint 2026-12 A1):
// S3 "Your representatives" — 2 U.S. Senators, U.S. Representative, State
// Senator, Assembly Member, Council Member, Mayor. Ordered by level, federal →
// local, never by party; the two Senators alphabetically by last name
// (gov-expert-brief §2.1). State/federal reps are followable before their
// level has content (decision M2); their card then says "Bills coming soon".

export interface RepLegislator {
  id: string
  fullName: string
  slug: string
  title: string | null
  district: string | null
  photoUrl: string | null
  party: string | null // shown as a text label only
}

export type RepOffice = 'U.S. Senator' | 'U.S. Representative' | 'State Senator' | 'Assembly Member' | 'Council Member' | 'Mayor'

export interface RepresentativeCard {
  office: RepOffice
  level: 'federal' | 'state' | 'city'
  districtLabel: string | null // "Congressional District 10", "Council District 39"
  legislator: RepLegislator | null
  comingSoon: boolean // no records for this office yet (roster not seeded): disabled "Coming soon" card
  vacant: boolean // records exist but nobody holds this seat: disabled card with VACANT_SEAT_TEXT
  note: string | null // one line under the name/office: BILLS_COMING_SOON, or the vacancy text
}

// Exact strings (gov-expert-brief §6)
export const BILLS_COMING_SOON = 'Bills coming soon'
export const VACANT_SEAT_TEXT = 'No one holds this seat right now.'

// Legislature slug per office; legislatures rows come from migrations 001 and 028
const BODY = {
  'U.S. Senator': 'us-senate',
  'U.S. Representative': 'us-house',
  'State Senator': 'ny-senate',
  'Assembly Member': 'ny-assembly',
  'Council Member': 'nyc-council',
} as const
type BodySlug = (typeof BODY)[keyof typeof BODY]

export interface FoundReps {
  senators: RepLegislator[]
  representative: RepLegislator | null
  stateSenator: RepLegislator | null
  assemblyMember: RepLegislator | null
  councilMember: RepLegislator | null
  mayor: RepLegislator | null
  seededBodies: Set<string> // legislatures that exist; a missing rep there is a vacancy, not "coming soon"
  coverage: Pick<Coverage, 'federal' | 'state'>
}

const SELECT = 'id, full_name, slug, title, district, photo_url, party'

function toRep(r: Record<string, unknown>): RepLegislator {
  return {
    id: r.id as string,
    fullName: r.full_name as string,
    slug: r.slug as string,
    title: (r.title as string | null) ?? null,
    district: r.district == null ? null : String(r.district),
    photoUrl: (r.photo_url as string | null) ?? null,
    party: (r.party as string | null) ?? null,
  }
}

const SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv'])
function lastName(fullName: string): string {
  const words = fullName.split(/\s+/).filter(Boolean)
  while (words.length > 1 && SUFFIXES.has(words[words.length - 1].toLowerCase().replace(/[.,]/g, ''))) words.pop()
  return words[words.length - 1] ?? fullName
}

export function buildRepresentatives(places: GuestPlace[], found: FoundReps): RepresentativeCard[] {
  const id = (type: GuestPlace['type']) => places.find((p) => p.type === type)?.id ?? null
  const council = id('council_district')
  if (!council) return [] // no NYC address resolved: S3 shows only "Active in…"

  const congressional = id('congressional')
  const senate = id('state_senate')
  const assembly = id('assembly')

  const card = (
    office: RepOffice,
    level: RepresentativeCard['level'],
    districtLabel: string | null,
    legislator: RepLegislator | null,
    body: BodySlug | null
  ): RepresentativeCard => {
    if (legislator) {
      const live = level === 'city' || found.coverage[level]
      return { office, level, districtLabel, legislator, comingSoon: false, vacant: false, note: live ? null : BILLS_COMING_SOON }
    }
    // No record: a vacancy once the body is seeded (and the address gave a district), else "Coming soon"
    // (city offices without a record are simply left out of the list by S3)
    const vacant = !!body && found.seededBodies.has(body) && districtLabel !== null
    return { office, level, districtLabel, legislator: null, comingSoon: !!body && !vacant, vacant, note: vacant ? VACANT_SEAT_TEXT : null }
  }

  const senators = [...found.senators].sort((a, b) => lastName(a.fullName).localeCompare(lastName(b.fullName)))
  return [
    card('U.S. Senator', 'federal', 'New York', senators[0] ?? null, BODY['U.S. Senator']),
    card('U.S. Senator', 'federal', 'New York', senators[1] ?? null, BODY['U.S. Senator']),
    card('U.S. Representative', 'federal', congressional ? `Congressional District ${congressional}` : null, found.representative, BODY['U.S. Representative']),
    card('State Senator', 'state', senate ? `State Senate District ${senate}` : null, found.stateSenator, BODY['State Senator']),
    card('Assembly Member', 'state', assembly ? `Assembly District ${assembly}` : null, found.assemblyMember, BODY['Assembly Member']),
    card('Council Member', 'city', `Council District ${council}`, found.councilMember, null),
    card('Mayor', 'city', 'New York City', found.mayor, null),
  ]
}

export async function getRepresentatives(supabase: SupabaseClient, places: GuestPlace[]): Promise<RepresentativeCard[]> {
  const council = places.find((p) => p.type === 'council_district')?.id
  if (!council) return []
  const district = (type: GuestPlace['type']) => places.find((p) => p.type === type)?.id ?? null
  const today = new Date().toISOString().slice(0, 10)

  // Current members of one body (term not ended), optionally in one district
  const members = (body: BodySlug, inDistrict: string | null | undefined, limit: number) => {
    let q = supabase
      .from('legislators')
      .select(`${SELECT}, term_end, legislatures!inner(slug)`)
      .eq('legislatures.slug', body)
      .eq('is_active', true)
      .or(`term_end.is.null,term_end.gte.${today}`)
    if (inDistrict !== undefined) q = q.eq('district', inDistrict)
    return q.order('full_name').limit(limit)
  }
  const none = Promise.resolve({ data: [] as Record<string, unknown>[], error: null })

  const [bodiesRes, senatorsRes, repRes, stateSenRes, assemblyRes, councilRes, mayorRes, coverage] = await Promise.all([
    supabase.from('legislatures').select('slug').in('slug', Object.values(BODY)),
    members('us-senate', undefined, 2),
    district('congressional') ? members('us-house', district('congressional'), 1) : none,
    district('state_senate') ? members('ny-senate', district('state_senate'), 1) : none,
    district('assembly') ? members('ny-assembly', district('assembly'), 1) : none,
    // Council members only: other bodies reuse district numbers
    supabase
      .from('legislators')
      .select(`${SELECT}, legislatures!inner(slug)`)
      .eq('legislatures.slug', 'nyc-council')
      .eq('district', council)
      .eq('is_active', true)
      .limit(1)
      .maybeSingle(),
    supabase
      .from('legislators')
      .select(SELECT)
      .eq('is_manual', true)
      .eq('title', 'Mayor')
      .eq('is_active', true)
      .limit(1)
      .maybeSingle(),
    getCoverage(supabase),
  ])
  if (councilRes.error) throw new Error(`council member read failed: ${councilRes.error.message}`)
  if (mayorRes.error) throw new Error(`mayor read failed: ${mayorRes.error.message}`)
  // State/federal reads fail softly (e.g. code deployed before migration 028): those cards show "Coming soon"
  for (const [what, res] of Object.entries({ senators: senatorsRes, representative: repRes, stateSenator: stateSenRes, assembly: assemblyRes })) {
    if (res.error) console.warn(`getRepresentatives: ${what} read failed: ${res.error.message}`)
  }

  const rows = (res: { data: Record<string, unknown>[] | null; error: unknown }) => (res.error ? [] : (res.data ?? []))
  const first = (res: { data: Record<string, unknown>[] | null; error: unknown }) => {
    const row = rows(res)[0]
    return row ? toRep(row) : null
  }
  return buildRepresentatives(places, {
    senators: rows(senatorsRes).map(toRep),
    representative: first(repRes),
    stateSenator: first(stateSenRes),
    assemblyMember: first(assemblyRes),
    councilMember: councilRes.data ? toRep(councilRes.data) : null,
    mayor: mayorRes.data ? toRep(mayorRes.data) : null,
    seededBodies: new Set(senatorsRes.error ? [] : (bodiesRes.data ?? []).map((b) => b.slug as string)),
    coverage,
  })
}
