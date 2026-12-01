import { createServerSupabaseClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { Users } from 'lucide-react'
import { Avatar } from '@/components/ui/Avatar'
import { Badge } from '@/components/ui/Badge'
import { EmptyState } from '@/components/ui/EmptyState'
import { PageHeader, PageShell } from '@/components/ui/PageShell'

export const metadata = {
  title: 'Followers | NYC Legislative Tracker',
}

export const revalidate = 0

export default async function FollowersPage() {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) redirect('/login?next=/followers')

  const [{ data: followersData }, { data: myFollowingData }] = await Promise.all([
    supabase
      .from('user_follows')
      .select('follower_id')
      .eq('following_id', user.id)
      .order('created_at', { ascending: false }),
    supabase
      .from('user_follows')
      .select('following_id')
      .eq('follower_id', user.id),
  ])

  const followerIds = (followersData ?? []).map((f) => f.follower_id)
  const { data: followerProfiles } = followerIds.length > 0
    ? await supabase
        .from('user_profiles')
        .select('id, username, display_name, bio')
        .in('id', followerIds)
    : { data: [] }

  const myFollowingIds = new Set((myFollowingData ?? []).map((f) => f.following_id))
  const profileMap = new Map((followerProfiles ?? []).map((p) => [p.id, p]))
  const followers = followerIds.flatMap((id) => {
    const profile = profileMap.get(id)
    return profile ? [{ ...profile, followsYouBack: myFollowingIds.has(profile.id) }] : []
  })

  return (
    <PageShell width="narrow">
      <PageHeader back={{ href: '/following', label: 'Watchlist' }} title="Followers" description={`People who follow you${followers.length ? ` · ${followers.length}` : ''}`} />
      {followers.length === 0 ? (
        <EmptyState icon={<Users />} title="No followers yet" body="When someone follows you, they show up here." />
      ) : (
        <ul className="m-0 flex list-none flex-col divide-y divide-divider overflow-hidden rounded-card border border-line bg-surface p-0">
          {followers.map((f) => (
            <li key={f.id}>
              <Link href={`/users/${f.username}`} className="flex items-center gap-4 px-4 py-3 text-ink no-underline hover:bg-canvas">
                <Avatar name={f.display_name} size="md" />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-body font-semibold">{f.display_name}</span>
                    {f.followsYouBack && <Badge tone="accent">You follow them</Badge>}
                  </span>
                  <span className="block text-small text-muted">@{f.username}</span>
                  {f.bio && <span className="mt-1 line-clamp-1 block text-small text-muted">{f.bio}</span>}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </PageShell>
  )
}
