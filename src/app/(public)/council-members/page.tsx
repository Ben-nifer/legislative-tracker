import { createServerSupabaseClient } from '@/lib/supabase/server'
import Link from 'next/link'
import { PageHeader, PageShell } from '@/components/ui/PageShell'
import { Tabs } from '@/components/ui/Tabs'
import MemberAvatar from '@/components/council/MemberAvatar'

export const metadata = {
  title: 'Council members | NYC Legislative Tracker',
  description: 'Browse current New York City Council members.',
}

export const revalidate = 3600

type SortKey = 'most_popular' | 'least_popular' | 'most_engaged'

type Member = {
  id: string
  full_name: string
  slug: string
  title?: string | null
  district?: string | null
  borough?: string | null
  party?: string | null
  email?: string | null
  photo_url?: string | null
}

type MemberStats = {
  support: number
  oppose: number
  neutral: number
  watching: number
  total: number
  popularityRatio: number
}

const SORT_TABS: { key: SortKey; label: string }[] = [
  { key: 'most_engaged', label: 'Most engaged' },
  { key: 'most_popular', label: 'Most support' },
  { key: 'least_popular', label: 'Most opposition' },
]

function MemberCard({ m, stats, sort, rank }: { m: Member; stats?: MemberStats; sort: SortKey; rank: number }) {
  return (
    <li className="relative flex min-w-0 items-start gap-3 rounded-card border border-line bg-surface p-4 transition-shadow hover:border-line-strong hover:shadow-card">
      <MemberAvatar name={m.full_name} photoUrl={m.photo_url} size="sm" />
      <div className="min-w-0 flex-1">
        <h2 className="m-0 truncate text-body font-semibold text-ink">
          <Link
            href={`/council-members/${m.slug}`}
            className="no-underline after:absolute after:inset-0 after:rounded-card hover:text-accent focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-accent"
          >
            {m.full_name}
          </Link>
        </h2>
        <p className="m-0 mt-0.5 text-small text-muted">
          {m.district ? `Council District ${m.district}` : (m.title ?? 'Council Member')}
          {m.borough ? ` · ${m.borough}` : ''}
          {m.party ? ` · ${m.party}` : ''}
        </p>
        {stats && stats.total > 0 ? (
          <p className="m-0 mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption">
            <span className="font-semibold text-success">{stats.support} support</span>
            <span className="font-semibold text-danger">{stats.oppose} oppose</span>
            <span className="font-semibold text-warning">{stats.neutral} neutral</span>
            <span className="ml-auto text-muted">
              {sort === 'most_popular' || sort === 'least_popular'
                ? stats.support + stats.oppose > 0
                  ? `${Math.round((stats.support / (stats.support + stats.oppose)) * 100)}% support`
                  : 'No stances yet'
                : `${stats.total.toLocaleString()} total`}
            </span>
          </p>
        ) : (
          <p className="m-0 mt-2 text-caption text-muted">No stances on their bills yet</p>
        )}
      </div>
      <span className="flex-none text-caption font-semibold text-muted tabular-nums" aria-label={`Rank ${rank}`}>
        #{rank}
      </span>
    </li>
  )
}

export default async function CouncilMembersPage({
  searchParams,
}: {
  searchParams: Promise<{ sort?: string }>
}) {
  const { sort: rawSort } = await searchParams
  const sort: SortKey =
    rawSort === 'most_popular' || rawSort === 'least_popular'
      ? rawSort
      : 'most_engaged'

  const supabase = await createServerSupabaseClient()

  const { data: members } = await supabase
    .from('legislators')
    .select('id, full_name, slug, district, borough, party, email, title, photo_url, legislatures!inner(slug)')
    .eq('legislatures.slug', 'nyc-council') // not the state/federal members from migration 028
    .eq('is_active', true)
    .order('district', { ascending: true })

  const memberList = members ?? []
  const memberIds = memberList.map((m) => m.id)

  // Fetch stances and comments first (small tables), then only look up sponsorships
  // for the legislation that actually has engagement. This avoids Supabase's 1000-row
  // default limit on the sponsorships table (47k+ rows for active members).
  const [{ data: stanceRows }, { data: commentRows }] = await Promise.all([
    supabase.from('user_stances').select('legislation_id, stance'),
    supabase.from('comments').select('legislation_id').eq('is_hidden', false),
  ])

  const engagedLegIds = [...new Set([
    ...(stanceRows ?? []).map((s) => s.legislation_id),
    ...(commentRows ?? []).map((c) => c.legislation_id),
  ])]

  const { data: sponsorships } = engagedLegIds.length > 0
    ? await supabase
        .from('sponsorships')
        .select('legislator_id, legislation_id')
        .in('legislation_id', engagedLegIds)
        .in('legislator_id', memberIds)
    : { data: [] }

  type LegStats = { support: number; oppose: number; neutral: number; watching: number; comments: number }
  const byLeg = new Map<string, LegStats>()
  for (const { legislation_id, stance } of stanceRows ?? []) {
    if (!byLeg.has(legislation_id)) byLeg.set(legislation_id, { support: 0, oppose: 0, neutral: 0, watching: 0, comments: 0 })
    const s = byLeg.get(legislation_id)!
    if (stance === 'support') s.support++
    else if (stance === 'oppose') s.oppose++
    else if (stance === 'neutral') s.neutral++
    else if (stance === 'watching') s.watching++
  }
  for (const { legislation_id } of commentRows ?? []) {
    if (!byLeg.has(legislation_id)) byLeg.set(legislation_id, { support: 0, oppose: 0, neutral: 0, watching: 0, comments: 0 })
    byLeg.get(legislation_id)!.comments++
  }

  const statsByMember = new Map<string, MemberStats>()
  for (const { legislator_id, legislation_id } of sponsorships ?? []) {
    const leg = byLeg.get(legislation_id)
    if (!leg) continue

    const current = statsByMember.get(legislator_id) ?? { support: 0, oppose: 0, neutral: 0, watching: 0, total: 0, popularityRatio: 0 }
    const support = current.support + leg.support
    const oppose = current.oppose + leg.oppose
    const neutral = current.neutral + leg.neutral
    const watching = current.watching + leg.watching
    const total = current.total + leg.support + leg.oppose + leg.neutral + leg.watching + leg.comments
    const popularityRatio = (support + oppose) > 0 ? support / (support + oppose) : 0

    statsByMember.set(legislator_id, { support, oppose, neutral, watching, total, popularityRatio })
  }

  const sortedMembers = [...memberList].sort((a, b) => {
    const sa = statsByMember.get(a.id) ?? { support: 0, oppose: 0, neutral: 0, watching: 0, total: 0, popularityRatio: 0 }
    const sb = statsByMember.get(b.id) ?? { support: 0, oppose: 0, neutral: 0, watching: 0, total: 0, popularityRatio: 0 }
    const nameAsc = a.full_name.localeCompare(b.full_name)

    if (sort === 'most_popular') {
      // Pure approval %: higher ratio = higher rank
      // No-data members have ratio=0 and naturally fall to the bottom
      const diff = sb.popularityRatio - sa.popularityRatio
      if (diff !== 0) return diff
      // Tiebreaker: more votes = higher confidence in the rating
      const voteDiff = (sb.support + sb.oppose) - (sa.support + sa.oppose)
      return voteDiff !== 0 ? voteDiff : nameAsc
    }

    if (sort === 'least_popular') {
      const aHasData = sa.support + sa.oppose > 0
      const bHasData = sb.support + sb.oppose > 0
      if (aHasData && !bHasData) return -1
      if (!aHasData && bHasData) return 1
      const diff = sa.popularityRatio - sb.popularityRatio
      if (diff !== 0) return diff
      const opposeDiff = sb.oppose - sa.oppose
      return opposeDiff !== 0 ? opposeDiff : nameAsc
    }

    // most_engaged (default)
    const diff = sb.total - sa.total
    return diff !== 0 ? diff : nameAsc
  })

  return (
    <PageShell width="wide">
      <PageHeader
        kind="NYC Council"
        title="Council members"
        description={`${memberList.length} members of the New York City Council, ranked by how people here respond to the bills they sponsor.`}
      >
        <Tabs
          label="Rank council members by"
          items={SORT_TABS.map((tab) => ({
            href: tab.key === 'most_engaged' ? '/council-members' : `/council-members?sort=${tab.key}`,
            label: tab.label,
            current: sort === tab.key,
          }))}
        />
      </PageHeader>

      <ol className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3">
        {sortedMembers.map((m, i) => (
          <MemberCard key={m.id} m={m} stats={statsByMember.get(m.id)} sort={sort} rank={i + 1} />
        ))}
      </ol>
    </PageShell>
  )
}
