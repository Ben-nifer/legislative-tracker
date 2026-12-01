'use client'

import { useState } from 'react'
import Link from 'next/link'
import { User, Clock, ChevronDown } from 'lucide-react'
import { format, formatDistanceToNow } from 'date-fns'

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

interface Props {
  sponsors: Sponsor[]
  upcomingHearings: Hearing[]
  history: HistoryItem[]
}

const SPONSORS_SHOWN = 5
const ACTIVITY_SHOWN = 4

function fmt(dateStr: string | null) {
  if (!dateStr) return null
  return format(new Date(dateStr), 'MMM d, yyyy')
}

function ShowMore({ expanded, total, noun, onClick, controls }: { expanded: boolean; total: number; noun: string; onClick: () => void; controls: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={expanded}
      aria-controls={controls}
      className="mt-3 inline-flex min-h-11 items-center gap-1 text-small font-semibold text-accent hover:text-accent-hover md:min-h-9"
    >
      {expanded ? 'Show less' : `Show all ${total} ${noun}`}
      <ChevronDown size={16} aria-hidden="true" className={`transition-transform ${expanded ? 'rotate-180' : ''}`} />
    </button>
  )
}

// Sponsors and the bill's timeline (upcoming hearings, then actions, newest first)
export default function SponsorActivityPanel({ sponsors, upcomingHearings, history }: Props) {
  const [showAllSponsors, setShowAllSponsors] = useState(false)
  const [showAllActivity, setShowAllActivity] = useState(false)

  const primarySponsor = sponsors.find((s) => s.is_primary)
  const coSponsors = sponsors.filter((s) => !s.is_primary)
  const ordered = primarySponsor ? [primarySponsor, ...coSponsors] : coSponsors
  const visibleSponsors = showAllSponsors ? ordered : ordered.slice(0, SPONSORS_SHOWN)

  type Entry = { kind: 'hearing'; item: Hearing } | { kind: 'action'; item: HistoryItem; index: number }
  const entries: Entry[] = [
    ...upcomingHearings.map((item) => ({ kind: 'hearing' as const, item })),
    ...history.map((item, index) => ({ kind: 'action' as const, item, index })),
  ]
  const visibleEntries = showAllActivity ? entries : entries.slice(0, ACTIVITY_SHOWN)

  const card = 'rounded-card border border-line bg-surface p-4 sm:p-5'
  const heading = 'm-0 mb-3 flex items-center gap-2 font-display text-heading font-bold text-ink'

  return (
    <div className="grid gap-5 md:grid-cols-2">
      <section className={card} aria-labelledby="sponsors-heading">
        <h2 id="sponsors-heading" className={heading}>
          <User size={18} aria-hidden="true" className="text-muted" /> Sponsors
          {sponsors.length > 0 && <span className="font-sans text-small font-semibold text-muted">{sponsors.length}</span>}
        </h2>
        {sponsors.length === 0 ? (
          <p className="m-0 text-small text-muted">No sponsors listed.</p>
        ) : (
          <ul id="sponsor-list" className="m-0 flex list-none flex-col p-0">
            {visibleSponsors.map((s) => (
              <li key={s.slug} className="flex min-h-11 items-center justify-between gap-2 border-b border-divider last:border-b-0">
                <Link href={`/council-members/${s.slug}`} className="flex min-h-11 items-center text-body font-semibold text-ink no-underline hover:text-accent">
                  {s.full_name}
                </Link>
                {s.is_primary ? (
                  <span className="flex-none rounded-full bg-accent-soft px-2.5 py-0.5 text-caption font-semibold text-accent">Primary sponsor</span>
                ) : (
                  s.district && <span className="flex-none text-caption text-muted">District {s.district}</span>
                )}
              </li>
            ))}
          </ul>
        )}
        {ordered.length > SPONSORS_SHOWN && (
          <ShowMore expanded={showAllSponsors} total={ordered.length} noun="sponsors" controls="sponsor-list" onClick={() => setShowAllSponsors((v) => !v)} />
        )}
      </section>

      <section className={card} aria-labelledby="activity-heading">
        <h2 id="activity-heading" className={heading}>
          <Clock size={18} aria-hidden="true" className="text-muted" /> Timeline
        </h2>
        {entries.length === 0 ? (
          <p className="m-0 text-small text-muted">No activity recorded yet.</p>
        ) : (
          <ol id="activity-list" className="relative m-0 flex list-none flex-col gap-4 border-l-2 border-divider p-0 pl-5">
            {visibleEntries.map((e) => {
              if (e.kind === 'hearing') {
                const h = e.item
                return (
                  <li key={`h-${h.id}`} className="relative">
                    <span aria-hidden="true" className="absolute top-1 -left-[27px] h-3 w-3 rounded-full border-2 border-surface bg-info" />
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-info-soft px-2 py-0.5 text-caption font-semibold text-info">Upcoming</span>
                      <p className="m-0 text-body font-semibold text-ink">{h.event_type ?? 'Hearing'}</p>
                    </div>
                    {h.event_date && (
                      <p className="m-0 mt-0.5 text-small text-muted">
                        {format(new Date(h.event_date), 'EEEE, MMM d, yyyy · h:mm a')} · {formatDistanceToNow(new Date(h.event_date), { addSuffix: true })}
                      </p>
                    )}
                    {h.location && <p className="m-0 mt-0.5 text-small text-muted">{h.location}</p>}
                  </li>
                )
              }
              const item = e.item
              const dot =
                item.passed_flag === true
                  ? 'bg-success'
                  : item.passed_flag === false
                    ? 'bg-danger'
                    : e.index === 0 && upcomingHearings.length === 0
                      ? 'bg-accent'
                      : 'bg-dash'
              return (
                <li key={item.id} className="relative">
                  <span aria-hidden="true" className={`absolute top-1 -left-[27px] h-3 w-3 rounded-full border-2 border-surface ${dot}`} />
                  <p className="m-0 text-body text-ink">
                    {item.action_text ?? 'Action recorded'}
                    {item.passed_flag === true && <span className="ml-2 rounded-full bg-success-soft px-2 py-0.5 text-caption font-semibold text-success">Passed</span>}
                    {item.passed_flag === false && <span className="ml-2 rounded-full bg-danger-soft px-2 py-0.5 text-caption font-semibold text-danger">Failed</span>}
                  </p>
                  {item.action_body_name && <p className="m-0 mt-0.5 text-small text-muted">{item.action_body_name}</p>}
                  {item.action_date && (
                    <p className="m-0 mt-0.5 text-caption text-muted">
                      {fmt(item.action_date)} · {formatDistanceToNow(new Date(item.action_date), { addSuffix: true })}
                    </p>
                  )}
                </li>
              )
            })}
          </ol>
        )}
        {entries.length > ACTIVITY_SHOWN && (
          <ShowMore expanded={showAllActivity} total={entries.length} noun="events" controls="activity-list" onClick={() => setShowAllActivity((v) => !v)} />
        )}
      </section>
    </div>
  )
}
