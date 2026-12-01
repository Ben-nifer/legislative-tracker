import { createServerSupabaseClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { formatDistanceToNow } from 'date-fns'
import { Bell, UserPlus, MessageSquare, FileText, Calendar, FilePen } from 'lucide-react'
import MarkAllReadButton from './MarkAllReadButton'
import { ButtonLink } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { PageHeader, PageShell } from '@/components/ui/PageShell'

export const metadata = {
  title: 'Notifications | NYC Legislative Tracker',
}

export const revalidate = 0

type NotificationType = 'new_follower' | 'comment_reply' | 'comment_upvote' | string

function NotificationIcon({ type }: { type: NotificationType }) {
  const cls = 'h-5 w-5'
  if (type === 'new_follower') return <UserPlus className={cls} />
  if (type === 'comment_reply' || type === 'comment_upvote') return <MessageSquare className={cls} />
  if (type === 'legislation_update') return <FileText className={cls} />
  if (type === 'hearing_alert') return <Calendar className={cls} />
  if (type === 'bill_amendment') return <FilePen className={cls} />
  return <Bell className={cls} />
}

export default async function NotificationsPage() {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) redirect('/login?next=/notifications')

  await supabase
    .from('notifications')
    .update({ read: true })
    .match({ user_id: user.id, read: false })

  const { data: notifications } = await supabase
    .from('notifications')
    .select('id, type, title, body, url, read, created_at')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })
    .limit(50)

  const items = notifications ?? []
  const hasUnread = items.some((n) => !n.read)

  return (
    <PageShell width="narrow">
      <PageHeader title="Notifications" description="Updates on bills you follow, hearings, and replies to your comments." actions={<MarkAllReadButton hasUnread={hasUnread} />} />

      {items.length === 0 ? (
        <EmptyState icon={<Bell />} title="No notifications yet" body="Follow a bill to hear about hearings, amendments and votes." action={<ButtonLink href="/legislation" variant="secondary" size="sm">Find bills to follow</ButtonLink>} />
      ) : (
        <ul className="m-0 flex list-none flex-col divide-y divide-divider overflow-hidden rounded-card border border-line bg-surface p-0">
          {items.map((n) => {
            const inner = (
              <>
                <span aria-hidden="true" className={`mt-0.5 flex h-9 w-9 flex-none items-center justify-center rounded-full ${n.read ? 'bg-pill text-muted' : 'bg-accent-soft text-accent'}`}>
                  <NotificationIcon type={n.type} />
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex items-center gap-2 text-body font-semibold text-ink">
                    {n.title}
                    {!n.read && <span className="rounded-full bg-accent px-1.5 text-overline font-bold text-on-accent uppercase">New</span>}
                  </span>
                  {n.body && <span className="text-small text-muted">{n.body}</span>}
                  <time dateTime={n.created_at} className="text-caption text-muted">
                    {formatDistanceToNow(new Date(n.created_at), { addSuffix: true })}
                  </time>
                </span>
              </>
            )
            const row = `flex items-start gap-3 px-4 py-3 ${n.read ? '' : 'bg-accent-soft/40'}`
            return (
              <li key={n.id}>
                {n.url ? (
                  <Link href={n.url} className={`${row} text-ink no-underline hover:bg-canvas`}>
                    {inner}
                  </Link>
                ) : (
                  <div className={row}>{inner}</div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </PageShell>
  )
}
