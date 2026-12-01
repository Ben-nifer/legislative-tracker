import { createServerSupabaseClient } from '@/lib/supabase/server'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { format } from 'date-fns'
import { Link as LinkIcon } from 'lucide-react'
import FollowUserButton from '@/components/profile/FollowUserButton'
import { Avatar } from '@/components/ui/Avatar'
import { PageShell } from '@/components/ui/PageShell'
import { Card } from '@/components/ui/Card'
import { Badge, StatusPill } from '@/components/ui/Badge'
import { SectionHeader } from '@/components/ui/SectionHeader'
import { EmptyState } from '@/components/ui/EmptyState'
import { readableTitle } from '@/lib/display/titles'
import OwnProfileEditor from './OwnProfileEditor'
import { PLATFORMS } from './platforms'
import AboutEditor from './AboutEditor'
import CouncilMemberFinder from '@/app/(auth)/profile/CouncilMemberFinder'

export const revalidate = 60

export async function generateMetadata({ params }: { params: Promise<{ username: string }> }) {
  const { username } = await params
  const supabase = await createServerSupabaseClient()
  const { data } = await supabase
    .from('user_profiles')
    .select('display_name')
    .eq('username', username)
    .maybeSingle()
  if (!data) return { title: 'Not Found' }
  return { title: `${data.display_name} | NYC Legislative Tracker` }
}

export default async function UserProfilePage({
  params,
}: {
  params: Promise<{ username: string }>
}) {
  const { username } = await params
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()

  const { data: profile } = await supabase
    .from('user_profiles')
    .select('id, username, display_name, bio, avatar_url, links')
    .eq('username', username)
    .maybeSingle()

  if (!profile) notFound()

  const isOwnProfile = user?.id === profile.id

  const baseQueries = [
    user && !isOwnProfile
      ? supabase
          .from('user_follows')
          .select('following_id')
          .match({ follower_id: user.id, following_id: profile.id })
          .maybeSingle()
      : Promise.resolve({ data: null }),
    supabase.from('user_follows').select('*', { count: 'exact', head: true }).eq('follower_id', profile.id),
    supabase.from('legislator_follows').select('*', { count: 'exact', head: true }).eq('user_id', profile.id),
    supabase.from('user_follows').select('*', { count: 'exact', head: true }).eq('following_id', profile.id),
    supabase.from('user_stances').select('*', { count: 'exact', head: true }).eq('user_id', profile.id).eq('stance', 'support'),
    supabase.from('user_stances').select('*', { count: 'exact', head: true }).eq('user_id', profile.id).eq('stance', 'oppose'),
    supabase.from('user_stances').select('*', { count: 'exact', head: true }).eq('user_id', profile.id).eq('stance', 'neutral'),
    supabase
      .from('legislation_follows')
      .select('legislation(id, slug, file_number, title, status)')
      .eq('user_id', profile.id)
      .order('created_at', { ascending: false })
      .limit(10),
    supabase
      .from('comments')
      .select('id, body, created_at, legislation(slug, file_number, title)')
      .eq('user_id', profile.id)
      .eq('is_hidden', false)
      .order('created_at', { ascending: false })
      .limit(5),
    supabase.from('user_interest_tags').select('tag:interest_tags(id, name, slug, is_predefined)').eq('user_id', profile.id),
  ] as const

  const ownerQueries = isOwnProfile
    ? [
        supabase
          .from('user_profiles')
          .select('notification_preferences, council_member_id, community_board, council_member:legislators(id, full_name, slug, district, borough, photo_url)')
          .eq('id', profile.id)
          .maybeSingle(),
        supabase.from('interest_tags').select('id, name, slug, is_predefined').eq('is_predefined', true).order('name'),
        supabase.from('user_interest_tags').select('tag:interest_tags(id, name, slug, is_predefined)').eq('user_id', profile.id),
      ] as const
    : null

  const results = await Promise.all(baseQueries)
  const [
    isFollowingResult,
    { count: userFollowingCount },
    { count: legislatorFollowingCount },
    { count: followersCount },
    { count: supportCount },
    { count: opposeCount },
    { count: neutralCount },
    { data: bookmarksData },
    { data: commentsData },
    { data: interestTagsData },
  ] = results

  const isFollowing = !!(isFollowingResult as { data: unknown }).data
  const followingCount = (userFollowingCount ?? 0) + (legislatorFollowingCount ?? 0)

  const interestTags = (interestTagsData ?? []).flatMap((r) => {
    const t = Array.isArray(r.tag) ? r.tag[0] : r.tag
    return t ? [t] : []
  })

  const bookmarks = (bookmarksData ?? []).flatMap((b) => {
    const leg = Array.isArray(b.legislation) ? b.legislation[0] : b.legislation
    return leg ? [leg] : []
  })

  const comments = (commentsData ?? []).map((c) => {
    const leg = Array.isArray(c.legislation) ? c.legislation[0] : c.legislation
    return { ...c, legislation: leg ?? null }
  })

  const activeLinks = ((profile.links ?? []) as { platform: string; url: string }[]).filter(l => l.url?.trim())

  let ownerData: {
    notificationPreferences: Record<string, boolean> | null
    communityBoard: string | null
    councilMember: { id: string; full_name: string; slug: string; district: number; borough: string | null; photo_url: string | null } | null
    predefinedTags: { id: string; name: string; slug: string; is_predefined: boolean }[]
    selectedIds: string[]
    customTags: { id: string; name: string; slug: string; is_predefined: boolean }[]
  } | null = null

  if (isOwnProfile && ownerQueries) {
    const [ownerProfileResult, predefinedTagsResult, userTagsResult] = await Promise.all(ownerQueries)
    const ownerProfile = ownerProfileResult.data
    const councilMemberRaw = ownerProfile?.council_member
    const councilMember = councilMemberRaw
      ? (Array.isArray(councilMemberRaw) ? councilMemberRaw[0] : councilMemberRaw) ?? null
      : null

    const predefinedTags = predefinedTagsResult.data ?? []
    const userTags = (userTagsResult.data ?? []).flatMap((r) => {
      const t = Array.isArray(r.tag) ? r.tag[0] : r.tag
      return t ? [t] : []
    })

    ownerData = {
      notificationPreferences: ownerProfile?.notification_preferences ?? null,
      communityBoard: ownerProfile?.community_board ?? null,
      councilMember: councilMember as typeof ownerData extends null ? never : NonNullable<typeof ownerData>['councilMember'],
      predefinedTags,
      selectedIds: userTags.map(t => t.id),
      customTags: userTags.filter(t => !t.is_predefined),
    }
  }

  return (
    <PageShell width="narrow" className="gap-5">
      <Card as="header" className="flex flex-col gap-4 sm:flex-row sm:items-start">
        <Avatar src={profile.avatar_url} name={profile.display_name} size="xl" />
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="m-0 font-display text-display-sm font-bold break-words text-ink">{profile.display_name}</h1>
              <p className="m-0 mt-0.5 text-body text-muted">@{profile.username}</p>
            </div>
            {isOwnProfile && ownerData && (
              <OwnProfileEditor
                profile={{
                  id: profile.id,
                  username: profile.username,
                  display_name: profile.display_name,
                  bio: profile.bio,
                  avatar_url: profile.avatar_url,
                  links: profile.links as { platform: string; url: string }[] | null,
                  notification_preferences: ownerData.notificationPreferences as {
                    hearing_alerts: boolean
                    bill_updates: boolean
                    comment_engagement: boolean
                    new_followers: boolean
                  } | null,
                }}
                predefinedTags={ownerData.predefinedTags}
                selectedIds={ownerData.selectedIds}
                customTags={ownerData.customTags}
              />
            )}
            {!isOwnProfile && <FollowUserButton targetUserId={profile.id} initialIsFollowing={isFollowing} isOwnProfile={isOwnProfile} />}
          </div>

          <p className="m-0 flex flex-wrap gap-x-4 gap-y-1 text-body text-muted">
            <span>
              <span className="font-semibold text-ink tabular-nums">{followersCount ?? 0}</span> followers
            </span>
            <span>
              <span className="font-semibold text-ink tabular-nums">{followingCount ?? 0}</span> following
            </span>
          </p>

          {activeLinks.length > 0 && (
            <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
              {activeLinks.map(({ platform, url }) => {
                const p = PLATFORMS.find((pl) => pl.key === platform)
                const Icon = p?.Icon ?? LinkIcon
                const href = url.startsWith('http') ? url : `https://${url}`
                return (
                  <li key={platform}>
                    <a
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-small font-semibold text-ink no-underline hover:border-accent hover:text-accent md:min-h-9"
                    >
                      <Icon size={14} aria-hidden="true" />
                      {p?.label ?? platform}
                    </a>
                  </li>
                )
              })}
            </ul>
          )}

          {interestTags.length > 0 && (
            <ul aria-label="Interests" className="m-0 flex list-none flex-wrap gap-1.5 p-0">
              {interestTags.map((tag) => (
                <li key={tag.id}>
                  <Badge tone={tag.is_predefined ? 'accent' : 'neutral'}>{tag.name}</Badge>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>

      <AboutEditor initialBio={profile.bio} displayName={profile.display_name} isOwnProfile={isOwnProfile} />

      {isOwnProfile && ownerData && <CouncilMemberFinder initialMember={ownerData.councilMember} initialCommunityBoard={ownerData.communityBoard} />}

      <section aria-labelledby="stances-heading" className="flex flex-col gap-2.5">
        <SectionHeader id="stances-heading" title="Stances" />
        <dl className="m-0 grid grid-cols-3 gap-3">
          {[
            { label: 'Supporting', value: supportCount ?? 0, tone: 'text-success', bg: 'bg-success-soft' },
            { label: 'Opposing', value: opposeCount ?? 0, tone: 'text-danger', bg: 'bg-danger-soft' },
            { label: 'Neutral', value: neutralCount ?? 0, tone: 'text-warning', bg: 'bg-warning-soft' },
          ].map((stat) => (
            <div key={stat.label} className={`flex flex-col items-center rounded-tile p-3 ${stat.bg}`}>
              <dt className={`order-2 text-small font-semibold ${stat.tone}`}>{stat.label}</dt>
              <dd className={`order-1 m-0 font-display text-title font-bold tabular-nums ${stat.tone}`}>{stat.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="following-heading" className="flex flex-col gap-2.5">
        <SectionHeader id="following-heading" title="Following" count={bookmarks.length || undefined} />
        {bookmarks.length === 0 ? (
          <Card padded={false}>
            <EmptyState variant="inline" title="Not following any legislation yet" />
          </Card>
        ) : (
          <ul className="m-0 flex list-none flex-col divide-y divide-divider overflow-hidden rounded-card border border-line bg-surface p-0">
            {bookmarks.map((item) => (
              <li key={item.id}>
                <Link href={`/legislation/${item.slug}`} className="flex flex-col gap-1 px-4 py-3 text-ink no-underline hover:bg-canvas">
                  <span className="flex flex-wrap items-center gap-2">
                    <StatusPill status={item.status} />
                    <span className="font-mono text-caption text-muted">{item.file_number}</span>
                  </span>
                  <span className="line-clamp-2 text-body font-semibold">{readableTitle(item.title)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="comments-heading" className="flex flex-col gap-2.5">
        <SectionHeader id="comments-heading" title="Recent comments" />
        {comments.length === 0 ? (
          <Card padded={false}>
            <EmptyState variant="inline" title="No comments yet" />
          </Card>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {comments.map((comment) => (
              <li key={comment.id} className="rounded-card border border-line bg-surface p-4">
                <p className="m-0 line-clamp-3 text-body text-ink">{comment.body}</p>
                <div className="mt-2 flex items-center justify-between gap-2">
                  {comment.legislation && (
                    <Link href={`/legislation/${comment.legislation.slug}`} className="inline-flex min-h-11 items-center font-mono text-small font-semibold text-accent hover:underline md:min-h-8">
                      {comment.legislation.file_number}
                    </Link>
                  )}
                  <time dateTime={comment.created_at} className="text-caption text-muted">
                    {format(new Date(comment.created_at), 'MMM d, yyyy')}
                  </time>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </PageShell>
  )
}
