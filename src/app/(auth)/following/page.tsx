import { createServerSupabaseClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { format } from 'date-fns'
import LegislationCard, { type LegislationCardData } from '@/components/legislation/LegislationCard'
import { Avatar } from '@/components/ui/Avatar'
import { Badge, StatusPill } from '@/components/ui/Badge'
import { ButtonLink } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { EmptyState } from '@/components/ui/EmptyState'
import { PageHeader, PageShell } from '@/components/ui/PageShell'
import { SectionHeader } from '@/components/ui/SectionHeader'
import { readableTitle } from '@/lib/display/titles'

export const metadata = {
  title: 'Watchlist | NYC Legislative Tracker',
}

export const revalidate = 0

export default async function FollowingPage() {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) redirect('/login?next=/following')

  const [
    { data: legislatorFollows },
    { data: topicFollows },
    { data: userFollows },
    { data: legislationFollows },
  ] = await Promise.all([
    supabase
      .from('legislator_follows')
      .select('legislator_id, legislator:legislators(id, full_name, slug, district, borough, party)')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false }),
    supabase
      .from('topic_follows')
      .select('topic_id, topic:topics(id, name, slug)')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false }),
    supabase
      .from('user_follows')
      .select('following_id')
      .eq('follower_id', user.id)
      .order('created_at', { ascending: false }),
    supabase
      .from('legislation_follows')
      .select(`
        legislation_id,
        notify_updates,
        notify_hearings,
        notify_amendments,
        legislation:legislation(
          id, file_number, slug, title, short_summary, status, type,
          intro_date, last_action_date, ai_summary, official_summary,
          legislation_stats(support_count, oppose_count, neutral_count, watching_count, comment_count, bookmark_count),
          sponsorships!left(is_primary, legislator:legislators(full_name, slug))
        )
      `)
      .eq('user_id', user.id)
      .order('created_at', { ascending: false }),
  ])

  const followingIds = (userFollows ?? []).map((f) => f.following_id)
  const { data: followedUserProfiles } = followingIds.length > 0
    ? await supabase
        .from('user_profiles')
        .select('id, username, display_name, bio')
        .in('id', followingIds)
    : { data: [] }

  const followedLegislationIds = (legislationFollows ?? []).map((f) => f.legislation_id)
  const { data: upcomingEvents } = followedLegislationIds.length > 0
    ? await supabase
        .from('events')
        .select('id, event_date, event_type, location, legislation_id, legislation:legislation(file_number, slug, title, short_summary)')
        .in('legislation_id', followedLegislationIds)
        .gte('event_date', new Date().toISOString())
        .order('event_date', { ascending: true })
        .limit(20)
    : { data: [] }

  const followedLegislators = (legislatorFollows ?? []).flatMap((f) => {
    const leg = Array.isArray(f.legislator) ? f.legislator[0] : f.legislator
    return leg ? [leg] : []
  })

  const followedTopics = (topicFollows ?? []).flatMap((f) => {
    const topic = Array.isArray(f.topic) ? f.topic[0] : f.topic
    return topic ? [topic] : []
  })

  const followedLegislation: LegislationCardData[] = (legislationFollows ?? []).flatMap((f) => {
    const leg = Array.isArray(f.legislation) ? f.legislation[0] : f.legislation
    if (!leg) return []
    const stats = Array.isArray((leg as any).legislation_stats)
      ? (leg as any).legislation_stats[0]
      : (leg as any).legislation_stats
    const sponsorships: { is_primary: boolean; legislator: { full_name: string; slug: string } | null }[] =
      (leg as any).sponsorships ?? []
    const primarySponsor = sponsorships.find((s) => s.is_primary)?.legislator
    return [{
      id: leg.id,
      file_number: leg.file_number,
      slug: leg.slug,
      title: leg.title,
      short_summary: (leg as any).short_summary ?? null,
      status: leg.status,
      type: (leg as any).type ?? 'introduction',
      intro_date: (leg as any).intro_date ?? null,
      last_action_date: (leg as any).last_action_date ?? null,
      ai_summary: (leg as any).ai_summary ?? null,
      official_summary: (leg as any).official_summary ?? null,
      stats: stats ?? null,
      primary_sponsor: primarySponsor?.full_name ?? null,
      primary_sponsor_slug: primarySponsor?.slug ?? null,
    }]
  })

  type UpcomingEvent = {
    id: string
    event_date: string
    event_type: string | null
    location: string | null
    legislation_id: string
    legislation: { file_number: string; slug: string; title: string; short_summary: string | null } | null
  }

  const eventsByDate = new Map<string, UpcomingEvent[]>()
  for (const ev of (upcomingEvents ?? []) as unknown as UpcomingEvent[]) {
    if (!ev.event_date) continue
    const leg = Array.isArray(ev.legislation) ? ev.legislation[0] : ev.legislation
    const dateKey = format(new Date(ev.event_date), 'yyyy-MM-dd')
    if (!eventsByDate.has(dateKey)) eventsByDate.set(dateKey, [])
    eventsByDate.get(dateKey)!.push({ ...ev, legislation: leg ?? null })
  }
  const sortedDates = [...eventsByDate.keys()].sort()

  const profileMap = new Map((followedUserProfiles ?? []).map((p) => [p.id, p]))
  const followedUsers = followingIds.flatMap((id) => {
    const profile = profileMap.get(id)
    return profile ? [profile] : []
  })

  let feedItems: {
    id: string; slug: string; file_number: string; title: string; short_summary: string | null
    status: string; intro_date: string | null; sponsor: string
  }[] = []

  if (followedLegislators.length > 0) {
    const legislatorIds = followedLegislators.map((l) => l.id)
    const { data: sponsorships } = await supabase
      .from('sponsorships')
      .select('is_primary, legislator_id, legislation:legislation(id, slug, file_number, title, short_summary, status, intro_date)')
      .in('legislator_id', legislatorIds)
      .order('legislation(intro_date)', { ascending: false })
      .limit(30)

    const seen = new Set<string>()
    feedItems = (sponsorships ?? [])
      .flatMap((s) => {
        const leg = Array.isArray(s.legislation) ? s.legislation[0] : s.legislation
        if (!leg || seen.has(leg.id)) return []
        seen.add(leg.id)
        const sponsor = followedLegislators.find((l) => l.id === s.legislator_id)
        return [{ ...leg, short_summary: (leg as any).short_summary ?? null, sponsor: sponsor?.full_name ?? '' }]
      })
      .slice(0, 20)
  }

  const list = 'm-0 flex list-none flex-col divide-y divide-divider overflow-hidden rounded-card border border-line bg-surface p-0'
  const tile = 'flex min-h-11 items-center gap-3 rounded-card border border-line bg-surface p-4 text-ink no-underline transition-shadow hover:border-line-strong hover:shadow-card'

  return (
    <PageShell width="default" className="gap-8">
      <PageHeader
        title="Watchlist"
        description="Bills, people, council members and topics you follow, with what’s coming up next."
        actions={<ButtonLink href="/followers" variant="secondary" size="sm">Your followers</ButtonLink>}
      />

      <section aria-labelledby="upcoming-heading" className="flex flex-col gap-3">
        <SectionHeader id="upcoming-heading" kind="Calendar" title="Coming up" />
        {sortedDates.length === 0 ? (
          <Card variant="dashed" className="text-small text-muted">No upcoming hearings or votes for bills you follow.</Card>
        ) : (
          <div className="flex flex-col gap-5">
            {sortedDates.map((dateKey) => {
              const events = eventsByDate.get(dateKey)!
              return (
                <div key={dateKey} className="flex flex-col gap-2">
                  <h3 className="m-0 text-overline font-bold uppercase text-muted">{format(new Date(dateKey + 'T12:00:00'), 'EEEE, MMMM d')}</h3>
                  <ul className={list}>
                    {events.map((ev) => {
                      const isVote = ev.event_type?.toLowerCase().includes('vote')
                      return (
                        <li key={ev.id} className="flex items-start gap-3 px-4 py-3">
                          <Badge tone={isVote ? 'warning' : 'info'} className="mt-0.5">{ev.event_type ?? 'Hearing'}</Badge>
                          <div className="min-w-0">
                            {ev.legislation && (
                              <Link href={`/legislation/${ev.legislation.slug}`} className="text-body font-semibold text-ink no-underline hover:text-accent">
                                <span className="mr-1.5 font-mono text-caption text-muted">{ev.legislation.file_number}</span>
                                {ev.legislation.short_summary ?? readableTitle(ev.legislation.title)}
                              </Link>
                            )}
                            <p className="m-0 mt-1 text-small text-muted">
                              {format(new Date(ev.event_date), 'h:mm a')}
                              {ev.location && ` · ${ev.location}`}
                            </p>
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              )
            })}
          </div>
        )}
      </section>

      <section aria-labelledby="bills-heading" className="flex flex-col gap-3">
        <SectionHeader id="bills-heading" kind="Your list" title="Bills you follow" count={followedLegislation.length || undefined} />
        {followedLegislation.length === 0 ? (
          <EmptyState title="You aren’t following any bills yet" body="Open a bill and tap Follow to hear about its hearings and votes." action={<ButtonLink href="/legislation" variant="secondary" size="sm">Find bills</ButtonLink>} />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {followedLegislation.map((leg) => (
              <LegislationCard key={leg.id} legislation={leg} initialFollowing={true} />
            ))}
          </div>
        )}
      </section>

      <section aria-labelledby="members-heading" className="flex flex-col gap-3">
        <SectionHeader id="members-heading" kind="Your list" title="Council members" count={followedLegislators.length || undefined} />
        {followedLegislators.length === 0 ? (
          <Card variant="dashed" className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-small text-muted">You’re not following any council members yet.</span>
            <ButtonLink href="/council-members" variant="secondary" size="sm">Browse council members</ButtonLink>
          </Card>
        ) : (
          <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3">
            {followedLegislators.map((m) => (
              <li key={m.id}>
                <Link href={`/council-members/${m.slug}`} className={tile}>
                  <Avatar name={m.full_name} size="md" />
                  <span className="min-w-0">
                    <span className="block truncate text-body font-semibold">{m.full_name}</span>
                    <span className="block text-small text-muted">
                      {m.district ? `Council District ${m.district}` : ''}
                      {m.district && m.borough ? ' · ' : ''}
                      {m.borough ?? ''}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="topics-heading" className="flex flex-col gap-3">
        <SectionHeader id="topics-heading" kind="Your list" title="Topics" count={followedTopics.length || undefined} />
        {followedTopics.length === 0 ? (
          <Card variant="dashed" className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-small text-muted">You’re not following any topics yet. Follow one from any bill page.</span>
            <ButtonLink href="/legislation" variant="secondary" size="sm">Search legislation</ButtonLink>
          </Card>
        ) : (
          <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
            {followedTopics.map((t) => (
              <li key={t.id}>
                <Link
                  href={`/legislation?topic=${t.slug}`}
                  className="inline-flex min-h-11 items-center rounded-full border-[1.5px] border-accent bg-accent-soft px-4 text-small font-semibold text-accent no-underline hover:bg-accent-soft-hover md:min-h-9"
                >
                  {t.name}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="people-heading" className="flex flex-col gap-3">
        <SectionHeader id="people-heading" kind="Your list" title="People" count={followedUsers.length || undefined} />
        {followedUsers.length === 0 ? (
          <Card variant="dashed" className="text-small text-muted">You’re not following anyone yet.</Card>
        ) : (
          <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3">
            {followedUsers.map((u) => (
              <li key={u.id}>
                <Link href={`/users/${u.username}`} className={tile}>
                  <Avatar name={u.display_name} size="md" />
                  <span className="min-w-0">
                    <span className="block truncate text-body font-semibold">{u.display_name}</span>
                    <span className="block truncate text-small text-muted">@{u.username}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {followedLegislators.length > 0 && (
        <section aria-labelledby="feed-heading" className="flex flex-col gap-3">
          <SectionHeader id="feed-heading" kind="Council members you follow" title="Their recent bills" />
          {feedItems.length === 0 ? (
            <Card variant="dashed" className="text-small text-muted">No recent legislation found.</Card>
          ) : (
            <ul className={list}>
              {feedItems.map((item) => (
                <li key={item.id}>
                  <Link href={`/legislation/${item.slug}`} className="flex flex-col gap-1 px-4 py-3 text-ink no-underline hover:bg-canvas">
                    <span className="flex flex-wrap items-center gap-2">
                      <StatusPill status={item.status} />
                      <span className="font-mono text-caption text-muted">{item.file_number}</span>
                      <span className="text-caption text-muted">by {item.sponsor}</span>
                      {item.intro_date && <span className="ml-auto text-caption text-muted">{format(new Date(item.intro_date), 'MMM d, yyyy')}</span>}
                    </span>
                    <span className="line-clamp-2 text-body font-semibold">{item.short_summary ?? readableTitle(item.title)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </PageShell>
  )
}
