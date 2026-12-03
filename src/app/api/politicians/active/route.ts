import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createServiceClient } from '@/lib/supabase/server'
import { ACTIVE_POLITICIANS_KEY } from '@/lib/ranking/precompute'
import { type ActivePolitician, interleaveBodies } from '@/lib/ranking/politicians'
import { partyLabel } from '@/lib/display/party'

// Onboarding S3 "Active in your jurisdictions" (recommendations-planv1.2.md §6.7).
// Reads the list the 15-minute precompute caches. Open to guests.
//
//   GET /api/politicians/active?jurisdictions=city:nyc,neighborhood:BK0602&exclude=<uuid>,<uuid>
//
// jurisdictions: the user's selected place keys; none → all covered jurisdictions.
// exclude: the user's own representatives, already shown under "Your representatives".

const LIMIT = 8 // spec §S3: about 8, with "See more" asking for up to MAX_LIMIT
const MAX_LIMIT = 24

// Which body covers a selected place. With nothing selected, only the Council
// ("Active in New York City"). State and federal members (migration 028) only
// appear once they have activity, i.e. once their level has content.
const NYC_PLACE_TYPES = new Set(['city', 'borough', 'council_district', 'neighborhood', 'area'])
const COUNCIL = 'nyc-council'
const BODY_FOR_PLACE: { matches: (type: string, id: string) => boolean; legislatureSlug: string }[] = [
  { matches: (type, id) => NYC_PLACE_TYPES.has(type) && (type !== 'city' || id === 'nyc'), legislatureSlug: COUNCIL },
  { matches: (type, id) => type === 'state_senate' || (type === 'state' && id === 'NY'), legislatureSlug: 'ny-senate' },
  { matches: (type, id) => type === 'assembly' || (type === 'state' && id === 'NY'), legislatureSlug: 'ny-assembly' },
  { matches: (type) => type === 'congressional' || type === 'federal', legislatureSlug: 'us-house' },
  { matches: (type) => type === 'federal', legislatureSlug: 'us-senate' },
]

const listParam = (max: number, item: z.ZodType<string, string>) =>
  z
    .string()
    .optional()
    .transform((v) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : []))
    .pipe(z.array(item).max(max))

const querySchema = z.object({
  jurisdictions: listParam(50, z.string().regex(/^[a-z_]+:[A-Za-z0-9:_-]+$/)),
  exclude: listParam(50, z.uuid()),
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).optional(),
})

export async function GET(request: Request) {
  const params = Object.fromEntries(new URL(request.url).searchParams)
  const parsed = querySchema.safeParse(params)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid request', issues: parsed.error.issues }, { status: 400 })
  }
  const { jurisdictions, exclude, limit } = parsed.data

  const supabase = createServiceClient()
  const [{ data: cached, error }, { data: legislatures }] = await Promise.all([
    supabase.from('widget_cache').select('items, config_version, computed_at').eq('widget_key', ACTIVE_POLITICIANS_KEY).maybeSingle(),
    supabase.from('legislatures').select('id, slug'),
  ])
  if (error) {
    console.error('Active politicians read failed:', error)
    return NextResponse.json({ error: 'Could not load politicians right now' }, { status: 502 })
  }

  const idBySlug = new Map((legislatures ?? []).map((l) => [l.slug as string, l.id as string]))
  const councilId = idBySlug.get(COUNCIL)
  let bodies = new Set(councilId ? [councilId] : []) // nothing selected: the Council
  if (jurisdictions.length) {
    bodies = new Set()
    for (const key of jurisdictions) {
      const [type, ...rest] = key.split(':')
      for (const rule of BODY_FOR_PLACE) {
        const id = idBySlug.get(rule.legislatureSlug)
        if (id && rule.matches(type, rest.join(':'))) bodies.add(id)
      }
    }
  }

  const excluded = new Set(exclude)
  const candidates = ((cached?.items ?? []) as ActivePolitician[]).filter(
    (p) => !excluded.has(p.legislatorId) && bodies.has(p.legislatureId) && (p.legislatureId === councilId || p.score > 0)
  )
  const ranked = interleaveBodies(candidates, limit ?? LIMIT)

  // Party is added here, after ranking, for the card label only (review 3.5); the
  // precompute never reads it. A failed lookup just leaves the label off.
  const { data: parties } = ranked.length
    ? await supabase.from('legislators').select('id, party').in('id', ranked.map((p) => p.legislatorId))
    : { data: [] }
  const partyById = new Map((parties ?? []).map((r) => [r.id as string, partyLabel(r.party as string | null)]))
  const politicians = ranked.map((p) => ({ ...p, party: partyById.get(p.legislatorId) ?? null }))

  return NextResponse.json(
    {
      heading: jurisdictions.length ? 'Active in your jurisdictions' : 'Active in New York City',
      politicians,
      hasMore: candidates.length > politicians.length,
      configVersion: cached?.config_version ?? null,
      computedAt: cached?.computed_at ?? null,
    },
    { headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' } }
  )
}
