'use client'

import { useState, useRef } from 'react'
import { usePathname } from 'next/navigation'
import { ThumbsUp, ThumbsDown, Minus, Bell, Users, MessageSquare } from 'lucide-react'
import { setStance, type Stance } from '@/app/actions/engagement'
import { followLegislation, unfollowLegislation } from '@/app/actions/social'
import { flags } from '@/lib/flags'
import { track } from '@/lib/analytics/track'
import type { PendingAction } from '@/lib/onboarding/session'
import SignInSheet from '@/components/onboarding/SignInSheet'
import { Avatar } from '@/components/ui/Avatar'

type Stats = {
  support_count: number
  oppose_count: number
  neutral_count: number
  watching_count: number
  comment_count: number
  bookmark_count: number
}

// Support / Oppose / Neutral are mutually exclusive. Fixed order, never
// sorted by count (gov-expert-brief §6). Colors: semantic tokens.
const OPINION_STANCES = [
  {
    value: 'support' as Stance,
    label: 'Support',
    icon: <ThumbsUp size={16} aria-hidden="true" />,
    activeClasses: 'border-success bg-success-soft text-success',
    bar: 'bg-success',
    countKey: 'support_count' as keyof Stats,
    tooltip: 'I support this legislation',
  },
  {
    value: 'oppose' as Stance,
    label: 'Oppose',
    icon: <ThumbsDown size={16} aria-hidden="true" />,
    activeClasses: 'border-danger bg-danger-soft text-danger',
    bar: 'bg-danger',
    countKey: 'oppose_count' as keyof Stats,
    tooltip: 'I oppose this legislation',
  },
  {
    value: 'neutral' as Stance,
    label: 'Neutral',
    icon: <Minus size={16} aria-hidden="true" />,
    activeClasses: 'border-warning bg-warning-soft text-warning',
    bar: 'bg-warning',
    countKey: 'neutral_count' as keyof Stats,
    tooltip: "I've reviewed this and have no strong opinion",
  },
]

const BUTTON = 'inline-flex min-h-11 items-center gap-2 rounded-full border-[1.5px] px-4 text-body font-semibold transition-colors'
const INACTIVE = 'border-line bg-surface text-ink hover:border-line-strong'
const DISABLED = 'border-line bg-surface text-muted opacity-60 cursor-not-allowed'

function applyStanceChange(stats: Stats, prev: Stance | null, next: Stance | null): Stats {
  const updated = { ...stats }
  const key = (s: Stance): keyof Stats =>
    s === 'support' ? 'support_count'
    : s === 'oppose' ? 'oppose_count'
    : 'neutral_count'

  if (prev) updated[key(prev)] = Math.max(0, updated[key(prev)] as number - 1)
  if (next) updated[key(next)] = (updated[key(next)] as number) + 1
  return updated
}

export default function EngagementSection({
  legislationId,
  initialStats,
  initialUserStance,
  initialWatching,
  isLoggedIn,
  friendsFollowing = [],
}: {
  legislationId: string
  initialStats: Stats
  initialUserStance: Stance | null
  initialWatching: boolean
  isLoggedIn: boolean
  friendsFollowing?: { display_name: string; username: string }[]
}) {
  const [stats, setStats] = useState<Stats>(initialStats)
  const [currentStance, setCurrentStance] = useState<Stance | null>(initialUserStance)
  const [isFollowing, setIsFollowing] = useState(initialWatching)
  const [pending, setPending] = useState(false)
  const [followPending, setFollowPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showFriendsTooltip, setShowFriendsTooltip] = useState(false)
  const tooltipRef = useRef<HTMLButtonElement>(null)
  // New onboarding: signed-out clicks open the sign-in sheet, and the action
  // completes after sign-in (spec §8). Without the flag they stay disabled.
  const gated = !isLoggedIn && flags.newOnboarding
  const locked = !isLoggedIn && !gated
  const pathname = usePathname()
  const [gate, setGate] = useState<{ mode: 'stance' | 'follow'; pending: PendingAction } | null>(null)

  async function handleStance(stance: Stance) {
    if (gated) {
      track('auth_prompt', { trigger: 'stance' })
      setGate({ mode: 'stance', pending: { action: 'stance', legislationId, stance } })
      return
    }
    if (!isLoggedIn || pending) return
    setError(null)

    const prev = currentStance
    const next = prev === stance ? null : stance
    const prevStats = stats

    setCurrentStance(next)
    setStats(applyStanceChange(stats, prev, next))

    setPending(true)
    const result = await setStance(legislationId, next)
    setPending(false)

    if (result.error) {
      setCurrentStance(prev)
      setStats(prevStats)
      setError(result.error)
    }
  }

  async function handleFollow() {
    if (gated) {
      track('auth_prompt', { trigger: 'follow' })
      setGate({ mode: 'follow', pending: { action: 'follow_legislation', legislationId } })
      return
    }
    if (!isLoggedIn || followPending) return
    setError(null)

    const prev = isFollowing
    const prevStats = stats
    setIsFollowing(!prev)
    setStats((s) => ({
      ...s,
      watching_count: prev ? Math.max(0, s.watching_count - 1) : s.watching_count + 1,
    }))

    setFollowPending(true)
    const result = prev
      ? await unfollowLegislation(legislationId)
      : await followLegislation(legislationId)
    setFollowPending(false)

    if (result.error) {
      setIsFollowing(prev)
      setStats(prevStats)
      setError(result.error)
    }
  }

  const total = stats.support_count + stats.oppose_count + stats.neutral_count

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Your stance">
          {OPINION_STANCES.map((s) => {
            const isActive = currentStance === s.value
            return (
              <button
                key={s.value}
                type="button"
                onClick={() => handleStance(s.value)}
                disabled={locked || pending}
                title={isLoggedIn ? s.tooltip : 'Sign in to take a stance'}
                aria-pressed={isActive}
                className={[BUTTON, locked || pending ? (isActive ? s.activeClasses + ' opacity-70' : DISABLED) : isActive ? s.activeClasses : INACTIVE].join(' ')}
              >
                {s.icon}
                <span>{s.label}</span>
                <span className="text-small tabular-nums opacity-80">{(stats[s.countKey] as number).toLocaleString()}</span>
              </button>
            )
          })}

          <span aria-hidden="true" className="mx-1 hidden h-6 w-px bg-line sm:block" />

          {/* Follow: independent of the stance */}
          <button
            type="button"
            onClick={handleFollow}
            disabled={locked || followPending}
            title={isLoggedIn ? (isFollowing ? 'Unfollow this bill' : 'Follow for updates') : 'Sign in to follow'}
            aria-pressed={isFollowing}
            className={['group', BUTTON, locked || followPending ? DISABLED : isFollowing ? 'border-info bg-info-soft text-info' : INACTIVE].join(' ')}
          >
            <Bell size={16} aria-hidden="true" />
            {isFollowing ? (
              <>
                <span className="group-hover:hidden">Following</span>
                <span className="hidden group-hover:inline">Unfollow</span>
              </>
            ) : (
              <span>Follow</span>
            )}
            <span className="text-small tabular-nums opacity-80">{stats.watching_count.toLocaleString()}</span>
          </button>
        </div>
        {locked && <p className="m-0 text-small text-muted">Sign in to take a stance or follow this bill.</p>}
        {error && (
          <p role="alert" className="m-0 text-small font-semibold text-danger">
            Couldn’t save that: {error}
          </p>
        )}
      </div>

      {total > 0 && (
        <div className="flex flex-col gap-2">
          <div className="flex h-2.5 overflow-hidden rounded-full bg-pill" aria-hidden="true">
            {OPINION_STANCES.map((s) => (
              <div key={s.value} className={`${s.bar} transition-all duration-300`} style={{ width: `${((stats[s.countKey] as number) / total) * 100}%` }} />
            ))}
          </div>
          <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-small text-muted">
            {OPINION_STANCES.map((s) => (
              <li key={s.value} className="flex items-center gap-1.5">
                <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${s.bar}`} />
                {s.label} {Math.round(((stats[s.countKey] as number) / total) * 100)}%
              </li>
            ))}
            <li className="ml-auto">{total.toLocaleString()} {total === 1 ? 'stance' : 'stances'}</li>
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-divider pt-4 text-small text-muted">
        <span className="flex items-center gap-1.5">
          <Users size={16} aria-hidden="true" />
          {stats.watching_count.toLocaleString()} following
        </span>
        {isLoggedIn && friendsFollowing.length > 0 && (
          <span className="relative inline-block">
            <button
              ref={tooltipRef}
              type="button"
              aria-expanded={showFriendsTooltip}
              onMouseEnter={() => setShowFriendsTooltip(true)}
              onMouseLeave={() => setShowFriendsTooltip(false)}
              onClick={() => setShowFriendsTooltip((v) => !v)}
              className="inline-flex min-h-11 items-center font-semibold text-accent underline decoration-dotted underline-offset-2 md:min-h-8"
            >
              {friendsFollowing.length} {friendsFollowing.length === 1 ? 'person' : 'people'} you follow
            </button>
            {showFriendsTooltip && (
              <div className="absolute bottom-full left-0 z-10 mb-2 w-56 rounded-tile border border-line bg-surface p-3 shadow-raised">
                <p className="m-0 mb-2 text-caption font-semibold text-muted">Following this bill</p>
                <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                  {friendsFollowing.map((f) => (
                    <li key={f.username} className="flex items-center gap-2">
                      <Avatar name={f.display_name} size="xs" />
                      <span className="truncate text-small text-ink">{f.display_name}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </span>
        )}
        <span className="flex items-center gap-1.5">
          <MessageSquare size={16} aria-hidden="true" />
          {stats.comment_count.toLocaleString()} {stats.comment_count === 1 ? 'comment' : 'comments'}
        </span>
      </div>

      {gated && (
        <SignInSheet open={!!gate} mode={gate?.mode ?? 'stance'} next={pathname} pending={gate?.pending} onClose={() => setGate(null)} />
      )}
    </div>
  )
}
