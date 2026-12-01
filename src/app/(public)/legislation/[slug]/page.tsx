import { createServerSupabaseClient } from '@/lib/supabase/server'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import ViewLogger from '@/components/legislation/ViewLogger'
import { ExternalLink, FileText } from 'lucide-react'
import { PageShell } from '@/components/ui/PageShell'
import { StatusPill } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { buttonClasses } from '@/components/ui/Button'
import { readableTitle } from '@/lib/display/titles'
import { format } from 'date-fns'
import CommentThread from '@/components/comments/CommentThread'
import EngagementSection from '@/components/legislation/EngagementSection'
import FollowTopicButton from '@/components/topics/FollowTopicButton'
import SponsorActivityPanel from '@/components/legislation/SponsorActivityPanel'

export const dynamic = 'force-dynamic'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type Sponsor = {
  full_name: string
  slug: string
  district: number | null
  is_primary: boolean
}

type HistoryItem = {
  id: string
  action_date: string | null
  action_text: string | null
  action_body_name: string | null
  passed_flag: boolean | null
}

type Hearing = {
  id: string
  event_date: string | null
  event_type: string | null
  location: string | null
  video_url: string | null
}

type LegislationDetail = {
  id: string
  file_number: string
  slug: string
  title: string
  short_summary: string | null
  status: string
  type: string
  intro_date: string | null
  last_action_date: string | null
  ai_summary: string | null
  official_summary: string | null
  legistar_url: string | null
  full_text_url: string | null
  committee_name: string | null
  sponsors: Sponsor[]
  history: HistoryItem[]
  upcoming_hearings: Hearing[]
  stats: {
    support_count: number
    oppose_count: number
    neutral_count: number
    watching_count: number
    comment_count: number
    bookmark_count: number
  }
  topics: { id: string; name: string; slug: string }[]
}

// ---------------------------------------------------------------------------
// Data fetching
// ---------------------------------------------------------------------------

async function getLegislation(slug: string): Promise<LegislationDetail | null> {
  const supabase = await createServerSupabaseClient()

  const { data, error } = await supabase
    .from('legislation')
    .select(`
      id,
      file_number,
      slug,
      title,
      short_summary,
      status,
      type,
      intro_date,
      last_action_date,
      ai_summary,
      official_summary,
      legistar_url,
      full_text_url,
      stats:legislation_stats(
        support_count,
        oppose_count,
        neutral_count,
        watching_count,
        comment_count,
        bookmark_count
      ),
      events(
        id,
        event_date,
        event_type,
        location,
        video_url
      ),
      legislation_topics(topic:topics(id, name, slug))
    `)
    .eq('slug', slug)
    .single()

  if (error || !data) return null

  const { data: historyRows } = await supabase
    .from('legislation_history')
    .select('id, action_date, action_text, action_body_name, passed_flag, sequence')
    .eq('legislation_id', data.id)
    .order('sequence', { ascending: false, nullsFirst: false })

  const { data: sponsorshipRows } = await supabase
    .from('sponsorships')
    .select('is_primary, legislator_id, legislators(full_name, slug, district)')
    .eq('legislation_id', data.id)

  const now = new Date()
  const statsRow = Array.isArray(data.stats) ? data.stats[0] : data.stats

  const sponsors: Sponsor[] = (sponsorshipRows ?? [])
    .flatMap((s) => {
      const legislator = Array.isArray(s.legislators) ? s.legislators[0] : s.legislators
      if (!legislator) return []
      return [{ full_name: legislator.full_name, slug: legislator.slug, district: legislator.district, is_primary: s.is_primary }]
    })
    .sort((a: Sponsor, b: Sponsor) => Number(b.is_primary) - Number(a.is_primary))

  const upcomingHearings: Hearing[] = (data.events ?? [])
    .filter((e: { event_date: string | null }) => e.event_date && new Date(e.event_date) >= now)
    .slice(0, 3)

  return {
    id: data.id,
    file_number: data.file_number,
    slug: data.slug,
    title: data.title,
    short_summary: data.short_summary ?? null,
    status: data.status,
    type: data.type ?? 'other',
    intro_date: data.intro_date,
    last_action_date: data.last_action_date,
    ai_summary: data.ai_summary,
    official_summary: data.official_summary,
    legistar_url: data.legistar_url,
    full_text_url: data.full_text_url,
    committee_name: null,
    sponsors,
    history: (historyRows ?? []).sort((a, b) => {
      if (a.sequence != null && b.sequence != null) return b.sequence - a.sequence
      return new Date(b.action_date ?? 0).getTime() - new Date(a.action_date ?? 0).getTime()
    }),
    upcoming_hearings: upcomingHearings,
    stats: {
      support_count: statsRow?.support_count ?? 0,
      oppose_count: statsRow?.oppose_count ?? 0,
      neutral_count: statsRow?.neutral_count ?? 0,
      watching_count: statsRow?.watching_count ?? 0,
      comment_count: statsRow?.comment_count ?? 0,
      bookmark_count: statsRow?.bookmark_count ?? 0,
    },
    topics: ((data.legislation_topics ?? []) as { topic: { id: string; name: string; slug: string } | { id: string; name: string; slug: string }[] | null }[])
      .flatMap((lt) => {
        const t = Array.isArray(lt.topic) ? lt.topic[0] : lt.topic
        return t ? [t] : []
      }),
  }
}

// ---------------------------------------------------------------------------
// Metadata
// ---------------------------------------------------------------------------

function isValidSummary(text: string | null | undefined): boolean {
  if (!text || text.trim().length < 20) return false
  if (/^\d+$/.test(text.trim())) return false
  return true
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const legislation = await getLegislation(slug)
  if (!legislation) return { title: 'Not Found' }
  const summary = isValidSummary(legislation.ai_summary)
    ? legislation.ai_summary
    : isValidSummary(legislation.official_summary)
    ? legislation.official_summary
    : null
  return {
    title: `${legislation.file_number}: ${headline(legislation)} | NYC Legislative Tracker`,
    description: summary ?? legislation.title,
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// AI headline when there is one, else the official title made readable (B4)
function headline(l: Pick<LegislationDetail, 'short_summary' | 'title' | 'type'>): string {
  return l.short_summary && isValidSummary(l.short_summary) ? l.short_summary : readableTitle(l.title, l.type)
}

function fmt(dateStr: string | null) {
  if (!dateStr) return null
  return format(new Date(dateStr), 'MMM d, yyyy')
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default async function LegislationDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params

  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()

  const legislation = await getLegislation(slug)
  if (!legislation) notFound()

  let userStance: 'support' | 'oppose' | 'neutral' | null = null
  let isFollowing = false
  let friendsFollowing: { display_name: string; username: string }[] = []
  let followedTopicIds = new Set<string>()

  if (user) {
    const [stanceResult, followResult, followingIdsResult, topicFollowsResult] = await Promise.all([
      supabase
        .from('user_stances')
        .select('stance')
        .match({ user_id: user.id, legislation_id: legislation.id })
        .maybeSingle(),
      supabase
        .from('legislation_follows')
        .select('legislation_id')
        .match({ user_id: user.id, legislation_id: legislation.id })
        .maybeSingle(),
      supabase
        .from('user_follows')
        .select('following_id')
        .eq('follower_id', user.id),
      supabase
        .from('topic_follows')
        .select('topic_id')
        .eq('user_id', user.id),
    ])
    userStance = (stanceResult.data?.stance as typeof userStance) ?? null
    isFollowing = !!followResult.data
    followedTopicIds = new Set((topicFollowsResult.data ?? []).map((r) => r.topic_id))

    const followingIds = (followingIdsResult.data ?? []).map((r) => r.following_id)
    if (followingIds.length > 0) {
      const { data: friendRows } = await supabase
        .from('legislation_follows')
        .select('user_id, user_profiles(display_name, username)')
        .eq('legislation_id', legislation.id)
        .in('user_id', followingIds)
        .limit(5)
      friendsFollowing = (friendRows ?? []).flatMap((r) => {
        const p = Array.isArray(r.user_profiles) ? r.user_profiles[0] : r.user_profiles
        return p ? [{ display_name: p.display_name, username: p.username }] : []
      })
    }
  }

  const summary = isValidSummary(legislation.ai_summary)
    ? legislation.ai_summary
    : isValidSummary(legislation.official_summary)
    ? legislation.official_summary
    : null
  const primarySponsor = legislation.sponsors.find((s) => s.is_primary)
  const title = headline(legislation)
  const typeLabel = legislation.type === 'resolution' ? 'Resolution' : legislation.type === 'introduction' ? 'Bill' : legislation.type

  const linkButton = buttonClasses({ variant: 'secondary', size: 'sm' })

  return (
    <PageShell width="narrow" className="gap-5">
      <ViewLogger legislationId={legislation.id} />

      <nav aria-label="Breadcrumb">
        <Link href="/legislation" className="inline-flex min-h-11 items-center gap-1 text-small font-semibold text-accent hover:text-accent-hover md:min-h-8">
          <span aria-hidden="true">←</span> Search legislation
        </Link>
      </nav>

      {/* Header */}
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <StatusPill status={legislation.status} />
          <span className="text-small font-semibold text-ink capitalize">{typeLabel}</span>
          <span className="font-mono text-small text-muted">{legislation.file_number}</span>
        </div>
        <h1 className="m-0 font-display text-display-sm font-bold text-ink sm:text-display">{title}</h1>
        {legislation.intro_date && (
          <p className="m-0 text-body text-muted">
            Introduced {fmt(legislation.intro_date)}
            {primarySponsor && (
              <>
                {' '}by{' '}
                <Link href={`/council-members/${primarySponsor.slug}`} className="font-semibold text-accent underline-offset-2 hover:underline">
                  {primarySponsor.full_name}
                </Link>
              </>
            )}
          </p>
        )}
        {legislation.topics.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {legislation.topics.map((topic) => (
              <FollowTopicButton
                key={topic.id}
                topicId={topic.id}
                topicName={topic.name}
                initialFollowing={followedTopicIds.has(topic.id)}
                isLoggedIn={!!user}
              />
            ))}
          </div>
        )}
      </header>

      {/* Engagement: stance, watch, counts */}
      <Card as="section" aria-labelledby="engagement-heading">
        <h2 id="engagement-heading" className="m-0 mb-4 font-display text-heading font-bold text-ink">
          Where do you stand?
        </h2>
        <EngagementSection
          legislationId={legislation.id}
          initialStats={legislation.stats}
          initialUserStance={userStance}
          initialWatching={isFollowing}
          isLoggedIn={!!user}
          friendsFollowing={friendsFollowing}
        />
      </Card>

      {/* Summary */}
      <Card as="section" aria-labelledby="summary-heading">
        <h2 id="summary-heading" className="m-0 mb-3 flex items-center gap-2 font-display text-heading font-bold text-ink">
          <FileText size={18} aria-hidden="true" className="text-muted" /> Summary
        </h2>
        {summary ? (
          <>
            <p className="m-0 text-base leading-relaxed text-ink">{summary}</p>
            {legislation.ai_summary && isValidSummary(legislation.ai_summary) && (
              <p className="m-0 mt-2 text-caption text-muted">Plain-language summary written by AI. It may not match the official wording.</p>
            )}
          </>
        ) : (
          <p className="m-0 text-body text-muted">No summary yet. The official title is below.</p>
        )}
        {title !== legislation.title && (
          <div className="mt-4 border-t border-divider pt-3">
            <h3 className="m-0 text-overline font-bold uppercase text-muted">Official title</h3>
            <p className="m-0 mt-1 text-small text-muted">{legislation.title}</p>
          </div>
        )}
        {(legislation.full_text_url || legislation.legistar_url) && (
          <div className="mt-4 flex flex-wrap gap-2">
            {legislation.full_text_url && (
              <a href={legislation.full_text_url} target="_blank" rel="noopener noreferrer" className={linkButton}>
                <ExternalLink size={16} aria-hidden="true" /> Read the full text
              </a>
            )}
            {legislation.legistar_url && (
              <a href={legislation.legistar_url} target="_blank" rel="noopener noreferrer" className={linkButton}>
                <ExternalLink size={16} aria-hidden="true" /> View on Legistar
              </a>
            )}
          </div>
        )}
      </Card>

      {/* Sponsors + timeline */}
      <SponsorActivityPanel sponsors={legislation.sponsors} upcomingHearings={legislation.upcoming_hearings} history={legislation.history} />

      {/* Comments */}
      <Card as="section" aria-label="Comments">
        <CommentThread legislationId={legislation.id} />
      </Card>
    </PageShell>
  )
}
