import { createServerSupabaseClient } from '@/lib/supabase/server'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ExternalLink, Mail } from 'lucide-react'
import { PageShell } from '@/components/ui/PageShell'
import { Card } from '@/components/ui/Card'
import { Badge, StatusPill } from '@/components/ui/Badge'
import { SectionHeader } from '@/components/ui/SectionHeader'
import { EmptyState } from '@/components/ui/EmptyState'
import { readableTitle } from '@/lib/display/titles'
import { format } from 'date-fns'
import FollowButton from '@/components/council/FollowButton'
import MemberAvatar from '@/components/council/MemberAvatar'

export const revalidate = 3600

// ---------------------------------------------------------------------------
// Metadata
// ---------------------------------------------------------------------------

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const supabase = await createServerSupabaseClient()
  const { data } = await supabase
    .from('legislators')
    .select('full_name, title')
    .eq('slug', slug)
    .maybeSingle()
  if (!data) return { title: 'Not Found' }
  return { title: `${data.full_name} | NYC Legislative Tracker` }
}

// ---------------------------------------------------------------------------
// Google News RSS fetch
// ---------------------------------------------------------------------------

type NewsItem = { title: string; link: string; pubDate: string; source: string }

async function fetchNewsItems(memberName: string): Promise<NewsItem[]> {
  try {
    const q = encodeURIComponent(`"${memberName}" "New York City"`)
    const res = await fetch(
      `https://news.google.com/rss/search?q=${q}&hl=en-US&gl=US&ceid=US:en`,
      { next: { revalidate: 3600 } }
    )
    if (!res.ok) return []
    const xml = await res.text()
    const items: NewsItem[] = []
    const matches = xml.matchAll(/<item>([\s\S]*?)<\/item>/g)
    for (const m of matches) {
      const block = m[1]
      const title = (
        block.match(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>/) ??
        block.match(/<title>([\s\S]*?)<\/title>/)
      )?.[1]?.trim() ?? ''
      const link = block.match(/<link>([\s\S]*?)<\/link>/)?.[1]?.trim() ?? ''
      const pubDate = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1]?.trim() ?? ''
      const source = (
        block.match(/<source[^>]*><!\[CDATA\[([\s\S]*?)\]\]><\/source>/) ??
        block.match(/<source[^>]*>([\s\S]*?)<\/source>/)
      )?.[1]?.trim() ?? ''
      if (title && link) {
        items.push({ title, link, pubDate, source })
        if (items.length >= 5) break
      }
    }
    return items
  } catch {
    return []
  }
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type Bill = {
  id: string
  slug: string
  file_number: string
  title: string
  status: string
  intro_date: string | null
  trending_score?: number
  engagement_7d?: number
}

// ---------------------------------------------------------------------------
// Compact bill card
// ---------------------------------------------------------------------------

function BillRow({ bill, rank }: { bill: Bill; rank?: number }) {
  return (
    <li>
      <Link href={`/legislation/${bill.slug}`} className="flex items-start gap-3 px-4 py-3 text-ink no-underline hover:bg-canvas">
        {rank != null && <span className="mt-0.5 w-5 flex-none text-small font-bold text-muted tabular-nums">{rank}</span>}
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex flex-wrap items-center gap-2">
            <StatusPill status={bill.status} />
            <span className="font-mono text-caption text-muted">{bill.file_number}</span>
            {bill.intro_date && <span className="ml-auto text-caption text-muted">{format(new Date(bill.intro_date), 'MMM d, yyyy')}</span>}
          </span>
          <span className="line-clamp-2 text-body font-semibold">{readableTitle(bill.title)}</span>
        </span>
      </Link>
    </li>
  )
}

function Stat({ value, label, detail }: { value: string; label: string; detail: string }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-tile bg-sunken p-3">
      <dt className="order-2 text-small font-semibold text-ink">{label}</dt>
      <dd className="order-1 m-0 font-display text-title font-bold text-ink tabular-nums">{value}</dd>
      <dd className="order-3 m-0 text-caption text-muted">{detail}</dd>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default async function CouncilMemberPage({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  const supabase = await createServerSupabaseClient()

  const { data: { user } } = await supabase.auth.getUser()

  const { data: member } = await supabase
    .from('legislators')
    .select(`
      id, full_name, slug, district, borough, party, email, title, is_active, photo_url,
      website_url, neighborhoods, community_boards, caucuses,
      legislator_committee_memberships(is_chair, committee:committees(name, slug))
    `)
    .eq('slug', slug)
    .maybeSingle()

  if (!member) notFound()

  // Parallel data fetching
  const [
    followResult,
    followerCountResult,
    sponsorshipsResult,
    allMembersResult,
  ] = await Promise.all([
    // Is current user following this member?
    user
      ? supabase
          .from('legislator_follows')
          .select('legislator_id')
          .match({ user_id: user.id, legislator_id: member.id })
          .maybeSingle()
      : Promise.resolve({ data: null }),

    // Follower count
    supabase
      .from('legislator_follows')
      .select('*', { count: 'exact', head: true })
      .eq('legislator_id', member.id),

    // This member's sponsored legislation (with stats for most-engaged calc)
    supabase
      .from('sponsorships')
      .select(`
        is_primary,
        legislation(
          id, slug, file_number, title, status, type, intro_date,
          legislation_stats(trending_score, engagement_7d)
        )
      `)
      .eq('legislator_id', member.id)
      .order('legislation(intro_date)', { ascending: false })
      .limit(60),

    // All active council member IDs (for popularity rank)
    supabase
      .from('legislators')
      .select('id, legislatures!inner(slug)')
      .eq('legislatures.slug', 'nyc-council')
      .eq('is_active', true),
  ])

  const isFollowing = !!followResult.data
  const followerCount = followerCountResult.count ?? 0
  const allMemberIds = (allMembersResult.data ?? []).map((m) => m.id)

  // Build bill lists
  const primaryBills: Bill[] = (sponsorshipsResult.data ?? [])
    .filter((s) => s.is_primary)
    .flatMap((s) => {
      const leg = Array.isArray(s.legislation) ? s.legislation[0] : s.legislation
      if (!leg) return []
      const stats = Array.isArray(leg.legislation_stats) ? leg.legislation_stats[0] : leg.legislation_stats
      return [{
        id: leg.id,
        slug: leg.slug,
        file_number: leg.file_number,
        title: leg.title,
        status: leg.status,
        intro_date: leg.intro_date,
        trending_score: stats?.trending_score ?? 0,
        engagement_7d: stats?.engagement_7d ?? 0,
      }]
    })

  const recentPrimaryBills = primaryBills.slice(0, 3)

  const mostEngagedBills = [...primaryBills]
    .sort((a, b) => (b.trending_score ?? 0) - (a.trending_score ?? 0))
    .slice(0, 3)

  // Popularity rank computation
  let popularityRank: number | null = null
  let totalRankedMembers = 0
  let memberApproval: number | null = null
  let memberSupportCount = 0
  let memberOpposeCount = 0

  if (allMemberIds.length > 0) {
    // Fetch stances first (small table), then only query sponsorships for engaged legislation.
    // The old approach (members → all sponsorships → stances) hit Supabase's 1000-row default
    // limit on sponsorships (47k+ rows), silently truncating results.
    const [{ data: stanceRows }, { data: commentRows }] = await Promise.all([
      supabase.from('user_stances').select('legislation_id, stance'),
      supabase.from('comments').select('legislation_id').eq('is_hidden', false),
    ])

    const engagedLegIds = [...new Set([
      ...(stanceRows ?? []).map((s) => s.legislation_id),
      ...(commentRows ?? []).map((c) => c.legislation_id),
    ])]

    if (engagedLegIds.length > 0) {
      const { data: allSponsorships } = await supabase
        .from('sponsorships')
        .select('legislator_id, legislation_id')
        .in('legislation_id', engagedLegIds)
        .in('legislator_id', allMemberIds)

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

      const statsByMember = new Map<string, { support: number; oppose: number; popularityRatio: number }>()
      for (const { legislator_id, legislation_id } of allSponsorships ?? []) {
        const leg = byLeg.get(legislation_id)
        if (!leg) continue
        const current = statsByMember.get(legislator_id) ?? { support: 0, oppose: 0, popularityRatio: 0 }
        const support = current.support + leg.support
        const oppose = current.oppose + leg.oppose
        const popularityRatio = (support + oppose) > 0 ? support / (support + oppose) : 0
        statsByMember.set(legislator_id, { support, oppose, popularityRatio })
      }

      const memberStats = statsByMember.get(member.id)
      if (memberStats) {
        memberSupportCount = memberStats.support
        memberOpposeCount = memberStats.oppose
        const memberRatio = memberStats.popularityRatio
        if (memberStats.support + memberStats.oppose > 0) {
          memberApproval = Math.round(memberRatio * 100)
          const membersWithData = [...statsByMember.values()].filter(s => s.support + s.oppose > 0)
          totalRankedMembers = membersWithData.length
          popularityRank = membersWithData.filter(s => s.popularityRatio > memberRatio).length + 1
        }
      }
    }
  }

  // Google News RSS
  const newsItems = await fetchNewsItems(member.full_name)

  // Committee memberships
  const memberships = (member.legislator_committee_memberships ?? []) as unknown as {
    is_chair: boolean
    committee: { name: string; slug: string } | null
  }[]
  const committees = memberships
    .filter((m) => m.committee)
    .sort((a, b) => Number(b.is_chair) - Number(a.is_chair))

  const hasDistrictInfo =
    member.borough || member.party || member.neighborhoods?.length ||
    member.community_boards?.length || member.website_url ||
    committees.length > 0 || member.caucuses?.length

  const dl = 'grid gap-x-4 gap-y-1 sm:grid-cols-[10rem_1fr]'
  const dt = 'text-small font-semibold text-muted'
  const dd = 'm-0 mb-2 text-body text-ink sm:mb-0'

  return (
    <PageShell width="narrow" className="gap-5">
      <nav aria-label="Breadcrumb">
        <Link href="/council-members" className="inline-flex min-h-11 items-center gap-1 text-small font-semibold text-accent hover:text-accent-hover md:min-h-8">
          <span aria-hidden="true">←</span> Council members
        </Link>
      </nav>

      <Card as="header" className="flex flex-col gap-4 sm:flex-row sm:items-start">
        <MemberAvatar name={member.full_name} photoUrl={member.photo_url} size="lg" />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="m-0 font-display text-display-sm font-bold text-ink">{member.full_name}</h1>
            {!member.is_active && <Badge>Former member</Badge>}
          </div>
          <p className="m-0 text-body text-muted">
            {member.title ?? 'Council Member'}
            {member.district ? ` · Council District ${member.district}` : ''}
            {member.borough ? ` · ${member.borough}` : ''}
          </p>
          {member.email && (
            <a href={`mailto:${member.email}`} className="inline-flex min-h-11 w-fit items-center gap-1.5 text-small font-semibold text-accent hover:underline md:min-h-8">
              <Mail size={16} aria-hidden="true" /> {member.email}
            </a>
          )}
          <div className="mt-1">
            <FollowButton legislatorId={member.id} initialFollowing={isFollowing} isLoggedIn={!!user} />
          </div>
        </div>
      </Card>

      <Card as="section" aria-labelledby="standing-heading">
        <h2 id="standing-heading" className="m-0 mb-1 font-display text-heading font-bold text-ink">On this site</h2>
        <p className="m-0 mb-4 text-small text-muted">How people here responded to the bills this member sponsors.</p>
        <dl className="m-0 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat value={memberApproval != null ? `${memberApproval}%` : '—'} label="Support" detail={memberSupportCount + memberOpposeCount > 0 ? `${memberSupportCount} support · ${memberOpposeCount} oppose` : 'No stances yet'} />
          <Stat value={popularityRank != null ? `#${popularityRank}` : '—'} label="Rank by support" detail={popularityRank != null ? `of ${totalRankedMembers} members with stances` : 'Not enough stances yet'} />
          <Stat value={followerCount.toLocaleString()} label="Followers" detail="people following here" />
          <Stat value={primaryBills.length.toLocaleString()} label="Bills sponsored" detail="as primary sponsor" />
        </dl>
      </Card>

      {hasDistrictInfo && (
        <Card as="section" aria-labelledby="district-heading">
          <h2 id="district-heading" className="m-0 mb-4 font-display text-heading font-bold text-ink">District and role</h2>
          <dl className={`m-0 ${dl}`}>
            {member.borough && (<><dt className={dt}>Borough</dt><dd className={dd}>{member.borough}</dd></>)}
            {member.party && (<><dt className={dt}>Party</dt><dd className={dd}>{member.party}</dd></>)}
            {member.neighborhoods?.length > 0 && (<><dt className={dt}>Neighborhoods</dt><dd className={dd}>{member.neighborhoods.join(', ')}</dd></>)}
            {member.community_boards?.length > 0 && (<><dt className={dt}>Community boards</dt><dd className={dd}>{member.community_boards.join(', ')}</dd></>)}
            {member.website_url && (
              <>
                <dt className={dt}>Website</dt>
                <dd className={dd}>
                  <a href={member.website_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold text-accent hover:underline">
                    Official website <ExternalLink size={14} aria-hidden="true" />
                  </a>
                </dd>
              </>
            )}
            {committees.length > 0 && (
              <>
                <dt className={dt}>Committees</dt>
                <dd className={dd}>
                  <ul className="m-0 flex list-none flex-col gap-1 p-0">
                    {committees.map((m) => (
                      <li key={m.committee!.slug} className="flex flex-wrap items-center gap-2">
                        {m.committee!.name}
                        {m.is_chair && <Badge tone="accent">Chair</Badge>}
                      </li>
                    ))}
                  </ul>
                </dd>
              </>
            )}
            {member.caucuses?.length > 0 && (<><dt className={dt}>Caucuses</dt><dd className={dd}>{member.caucuses.join(', ')}</dd></>)}
          </dl>
        </Card>
      )}

      <section aria-labelledby="recent-heading" className="flex flex-col gap-2.5">
        <SectionHeader id="recent-heading" kind="Sponsored" title="Recent bills" />
        {recentPrimaryBills.length === 0 ? (
          <EmptyState variant="inline" title="No sponsored bills yet" className="rounded-card border border-line bg-surface" />
        ) : (
          <ul className="m-0 flex list-none flex-col divide-y divide-divider overflow-hidden rounded-card border border-line bg-surface p-0">
            {recentPrimaryBills.map((bill) => <BillRow key={bill.id} bill={bill} />)}
          </ul>
        )}
      </section>

      <section aria-labelledby="engaged-heading" className="flex flex-col gap-2.5">
        <SectionHeader id="engaged-heading" kind="Sponsored" title="Most engaged bills" />
        {mostEngagedBills.length === 0 ? (
          <EmptyState variant="inline" title="No engagement yet" body="Bills show up here once people take a stance or comment." className="rounded-card border border-line bg-surface" />
        ) : (
          <ol className="m-0 flex list-none flex-col divide-y divide-divider overflow-hidden rounded-card border border-line bg-surface p-0">
            {mostEngagedBills.map((bill, i) => <BillRow key={bill.id} bill={bill} rank={i + 1} />)}
          </ol>
        )}
      </section>

      <section aria-labelledby="news-heading" className="flex flex-col gap-2.5">
        <SectionHeader id="news-heading" kind="Google News" title="In the news" />
        {newsItems.length === 0 ? (
          <EmptyState variant="inline" title="No recent news found" className="rounded-card border border-line bg-surface" />
        ) : (
          <ul className="m-0 flex list-none flex-col divide-y divide-divider overflow-hidden rounded-card border border-line bg-surface p-0">
            {newsItems.map((item, i) => (
              <li key={i}>
                <a href={item.link} target="_blank" rel="noopener noreferrer" className="flex flex-col gap-1 px-4 py-3 text-ink no-underline hover:bg-canvas">
                  <span className="line-clamp-2 text-body font-semibold">{item.title}</span>
                  <span className="text-caption text-muted">
                    {[item.source, item.pubDate && new Date(item.pubDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })].filter(Boolean).join(' · ')}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>
    </PageShell>
  )
}
