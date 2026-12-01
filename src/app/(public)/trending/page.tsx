import { createServerSupabaseClient } from '@/lib/supabase/server'
import LegislationCard, {
  type LegislationCardData,
} from '@/components/legislation/LegislationCard'
import { ChevronLeft, ChevronRight, TrendingUp } from 'lucide-react'
import { ButtonLink } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { PageHeader, PageShell } from '@/components/ui/PageShell'
import { Tabs } from '@/components/ui/Tabs'

export const metadata = {
  title: 'Trending | NYC Legislative Tracker',
  description: 'See which NYC Council legislation is gaining the most attention.',
}

export const revalidate = 900

type Period = '24h' | '7d' | 'month' | 'year' | 'all'

const STATS_FIELDS = `
  support_count, oppose_count, neutral_count, watching_count,
  comment_count, bookmark_count, engagement_24h, engagement_7d, trending_score,
  legislation!inner(
    id, file_number, slug, title, short_summary, status, type,
    intro_date, last_action_date, ai_summary, official_summary,
    sponsorships(is_primary, legislator:legislators(full_name, slug))
  )
`

function buildCard(row: Record<string, unknown>): LegislationCardData | null {
  const leg = Array.isArray(row.legislation) ? (row.legislation as unknown[])[0] : row.legislation
  if (!leg || typeof leg !== 'object') return null
  const l = leg as Record<string, unknown>
  if (l.type !== 'introduction') return null

  const sponsorships = (l.sponsorships as { is_primary: boolean; legislator: unknown }[] | null) ?? []
  const primarySponsorship = sponsorships.find((s) => s.is_primary)
  const rawLegislator = primarySponsorship
    ? Array.isArray(primarySponsorship.legislator)
      ? (primarySponsorship.legislator as unknown[])[0]
      : primarySponsorship.legislator
    : null
  const legislator = rawLegislator as { full_name?: string; slug?: string } | null

  return {
    id: l.id as string,
    file_number: l.file_number as string,
    slug: l.slug as string,
    title: l.title as string,
    short_summary: (l.short_summary as string | null) ?? null,
    status: l.status as string,
    type: l.type as string,
    intro_date: (l.intro_date as string | null) ?? null,
    last_action_date: (l.last_action_date as string | null) ?? null,
    ai_summary: (l.ai_summary as string | null) ?? null,
    official_summary: (l.official_summary as string | null) ?? null,
    stats: {
      support_count: (row.support_count as number) ?? 0,
      oppose_count: (row.oppose_count as number) ?? 0,
      neutral_count: (row.neutral_count as number) ?? 0,
      watching_count: (row.watching_count as number) ?? 0,
      comment_count: (row.comment_count as number) ?? 0,
      bookmark_count: (row.bookmark_count as number) ?? 0,
    },
    primary_sponsor: legislator?.full_name ?? null,
    primary_sponsor_slug: legislator?.slug ?? null,
  }
}

async function getTrending(period: Period): Promise<LegislationCardData[]> {
  const supabase = await createServerSupabaseClient()

  // 24h and 7d: use pre-computed engagement columns
  if (period === '24h' || period === '7d') {
    const orderCol = period === '24h' ? 'engagement_24h' : 'engagement_7d'
    const { data, error } = await supabase
      .from('legislation_stats')
      .select(STATS_FIELDS)
      .gt(orderCol, 0)
      .order(orderCol, { ascending: false })
      .limit(100)

    if (error) { console.error('Error fetching trending:', error.message); return [] }
    return (data ?? []).map(r => buildCard(r as unknown as Record<string, unknown>)).filter(Boolean) as LegislationCardData[]
  }

  // month / year / all: aggregate engagement_events in JS, then fetch details
  let sinceDate: string | null = null
  if (period === 'month') {
    const now = new Date()
    sinceDate = new Date(now.getFullYear(), now.getMonth(), 1).toISOString()
  } else if (period === 'year') {
    sinceDate = new Date(new Date().getFullYear(), 0, 1).toISOString()
  }

  let eventsQuery = supabase
    .from('engagement_events')
    .select('legislation_id')
    .limit(3000)

  if (sinceDate) {
    eventsQuery = eventsQuery.gte('created_at', sinceDate)
  }

  const { data: events } = await eventsQuery

  const counts = new Map<string, number>()
  for (const e of events ?? []) {
    if (e.legislation_id) {
      counts.set(e.legislation_id, (counts.get(e.legislation_id) ?? 0) + 1)
    }
  }

  const topIds = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 100)
    .map(([id]) => id)

  if (topIds.length === 0) return []

  const { data, error } = await supabase
    .from('legislation_stats')
    .select(STATS_FIELDS)
    .in('legislation_id', topIds)

  if (error) { console.error('Error fetching trending details:', error.message); return [] }

  const byId = new Map<string, LegislationCardData>()
  for (const row of data ?? []) {
    const card = buildCard(row as unknown as Record<string, unknown>)
    if (card) byId.set(card.id, card)
  }

  // return in engagement-count order
  return topIds.map(id => byId.get(id)).filter(Boolean) as LegislationCardData[]
}

function periodLabel(period: Period): string {
  if (period === '24h') return 'past 24 hours'
  if (period === '7d') return 'past 7 days'
  if (period === 'month') return 'this month'
  if (period === 'year') return 'this year'
  return 'all time'
}

const PAGE_SIZE = 10

export default async function TrendingPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string; page?: string }>
}) {
  const { period: rawPeriod, page: rawPage } = await searchParams
  const validPeriods: Period[] = ['24h', '7d', 'month', 'year', 'all']
  const period: Period = validPeriods.includes(rawPeriod as Period) ? (rawPeriod as Period) : '24h'

  const parsedPage = parseInt(rawPage ?? '1', 10)
  const requestedPage = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1

  const items = await getTrending(period)

  const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE))
  const page = Math.min(requestedPage, totalPages)
  const pageItems = items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
  const hasNext = page * PAGE_SIZE < items.length
  const hasPrev = page > 1
  const startRank = (page - 1) * PAGE_SIZE + 1
  const endRank = Math.min(page * PAGE_SIZE, items.length)

  const PERIODS: { key: Period; label: string }[] = [
    { key: '24h', label: '24 hours' },
    { key: '7d', label: '7 days' },
    { key: 'month', label: 'This month' },
    { key: 'year', label: 'This year' },
    { key: 'all', label: 'All time' },
  ]

  return (
    <PageShell width="wide">
      <PageHeader
        back={{ href: '/legislation', label: 'Search legislation' }}
        kind="Everyone"
        title="Trending"
        description="NYC Council bills getting the most attention here: stances, comments, follows and views."
      >
        <Tabs label="Time period" items={PERIODS.map((p) => ({ href: `/trending?period=${p.key}`, label: p.label, current: period === p.key }))} />
        {items.length > 0 && (
          <p className="m-0 text-small text-muted">
            Showing #{startRank}–#{endRank} by engagement, {periodLabel(period)}
          </p>
        )}
      </PageHeader>

      {items.length === 0 ? (
        <EmptyState
          icon={<TrendingUp />}
          title="Nothing trending yet"
          body={`Trending counts stances, comments, follows and views from the ${periodLabel(period)}. Try a longer period.`}
          action={period !== 'all' ? <ButtonLink href="/trending?period=all" variant="secondary" size="sm">See all time</ButtonLink> : undefined}
        />
      ) : (
        <>
          <ol className="m-0 grid list-none gap-4 p-0 sm:grid-cols-2 xl:grid-cols-3">
            {pageItems.map((item, i) => (
              <li key={item.id} className="flex flex-col gap-1.5">
                <span className="text-caption font-bold text-muted tabular-nums">#{startRank + i}</span>
                <LegislationCard legislation={item} />
              </li>
            ))}
          </ol>

          {(hasPrev || hasNext) && (
            <nav aria-label="Pages" className="flex items-center justify-center gap-3 pt-2">
              {hasPrev ? (
                <ButtonLink href={`/trending?period=${period}&page=${page - 1}`} variant="secondary" size="sm">
                  <ChevronLeft size={16} aria-hidden="true" /> Previous
                </ButtonLink>
              ) : (
                <span className="w-28" />
              )}
              <span className="text-small font-semibold text-muted">
                Page {page} of {totalPages}
              </span>
              {hasNext ? (
                <ButtonLink href={`/trending?period=${period}&page=${page + 1}`} variant="secondary" size="sm">
                  Next <ChevronRight size={16} aria-hidden="true" />
                </ButtonLink>
              ) : (
                <span className="w-28" />
              )}
            </nav>
          )}
        </>
      )}
    </PageShell>
  )
}
