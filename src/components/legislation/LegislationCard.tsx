'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Bell, Check, MessageSquare, Minus, ThumbsDown, ThumbsUp } from 'lucide-react'
import { followLegislation, unfollowLegislation } from '@/app/actions/social'
import { StatusPill } from '@/components/ui/Badge'
import { cx } from '@/components/ui/cx'
import { readableTitle } from '@/lib/display/titles'

export type LegislationCardData = {
  id: string
  file_number: string
  slug: string
  title: string
  short_summary: string | null
  status: string
  type: 'resolution' | 'introduction' | string
  intro_date: string | null
  last_action_date: string | null
  last_action_text?: string | null
  ai_summary: string | null
  official_summary: string | null
  committee_name?: string | null
  stats: {
    support_count: number
    oppose_count: number
    neutral_count: number
    watching_count: number
    comment_count: number
    bookmark_count: number
  } | null
  primary_sponsor?: string | null
  primary_sponsor_slug?: string | null
}

function isValidSummary(text: string | null | undefined): boolean {
  if (!text || text.trim().length < 20) return false
  if (/^\d+$/.test(text.trim())) return false
  return true
}

// AI headline when there is one; otherwise the official title made readable
// (gov-expert-brief §3). The summary below the title carries the details.
export function cardTitle(item: Pick<LegislationCardData, 'short_summary' | 'title' | 'type'>): string {
  if (item.short_summary && isValidSummary(item.short_summary)) return item.short_summary
  return readableTitle(item.title, item.type)
}

function Stat({ icon, count, label, className }: { icon: React.ReactNode; count: number; label: string; className: string }) {
  return (
    <span className={cx('inline-flex items-center gap-1 text-small font-semibold tabular-nums', className)} title={label}>
      {icon}
      {count.toLocaleString()}
      <span className="sr-only"> {label}</span>
    </span>
  )
}

// Level 1 card (CLAUDE.md): status, number, headline, summary, engagement counts
// and a follow toggle. The headline link covers the card; the follow button
// sits above it so the two never nest.
export default function LegislationCard({
  legislation,
  initialFollowing = false,
}: {
  legislation: LegislationCardData
  initialFollowing?: boolean
}) {
  const [isFollowing, setIsFollowing] = useState(initialFollowing)

  const stats = legislation.stats ?? {
    support_count: 0,
    oppose_count: 0,
    neutral_count: 0,
    watching_count: 0,
    comment_count: 0,
    bookmark_count: 0,
  }
  const title = cardTitle(legislation)
  const summary = isValidSummary(legislation.ai_summary)
    ? legislation.ai_summary
    : isValidSummary(legislation.official_summary)
      ? legislation.official_summary
      : null

  return (
    <article className="group relative flex flex-col gap-2.5 rounded-card border border-line bg-surface p-4 transition-shadow hover:border-line-strong hover:shadow-card">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2 pt-1">
          <StatusPill status={legislation.status} />
          <span className="font-mono text-caption text-muted">{legislation.file_number}</span>
        </div>
        <button
          type="button"
          onClick={async () => {
            const prev = isFollowing
            setIsFollowing(!prev)
            const result = prev ? await unfollowLegislation(legislation.id) : await followLegislation(legislation.id)
            if (result.error) setIsFollowing(prev)
          }}
          aria-pressed={isFollowing}
          className={cx(
            'group/btn relative z-10 inline-flex min-h-11 flex-none items-center gap-1.5 rounded-full border-[1.5px] px-3 text-small font-semibold transition-colors md:min-h-9',
            isFollowing ? 'border-accent bg-accent-soft text-accent' : 'border-line bg-surface text-ink hover:border-accent hover:text-accent'
          )}
        >
          {isFollowing ? <Check size={14} aria-hidden="true" /> : <Bell size={14} aria-hidden="true" />}
          {isFollowing ? (
            <>
              <span className="group-hover/btn:hidden">Following</span>
              <span className="hidden group-hover/btn:inline">Unfollow</span>
            </>
          ) : (
            <span>Follow</span>
          )}
          <span className="sr-only"> {legislation.file_number}</span>
        </button>
      </div>

      <h3 className="m-0 line-clamp-3 text-body font-semibold leading-snug text-ink">
        <Link
          href={`/legislation/${legislation.slug}`}
          className="no-underline after:absolute after:inset-0 after:rounded-card group-hover:text-accent focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-accent"
        >
          {title}
        </Link>
      </h3>

      {summary ? (
        <p className="m-0 line-clamp-2 text-small text-muted">{summary}</p>
      ) : (
        <p className="m-0 text-small text-muted italic">No summary yet</p>
      )}

      <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-divider pt-3">
        {/* Fixed order, never sorted by size (gov-expert-brief §6) */}
        <Stat icon={<ThumbsUp size={14} aria-hidden="true" />} count={stats.support_count} label="support" className="text-success" />
        <Stat icon={<ThumbsDown size={14} aria-hidden="true" />} count={stats.oppose_count} label="oppose" className="text-danger" />
        <Stat icon={<Minus size={14} aria-hidden="true" />} count={stats.neutral_count} label="neutral" className="text-warning" />
        <Stat icon={<MessageSquare size={14} aria-hidden="true" />} count={stats.comment_count} label="comments" className="ml-auto text-muted" />
      </div>
    </article>
  )
}
