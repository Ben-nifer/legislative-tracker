import Link from 'next/link'
import type { ReactNode } from 'react'
import { cx } from './cx'

// Section title as on the home page: small uppercase kind label, the name, an
// optional count, and "See all" / an action on the right.
export function SectionHeader({
  title,
  kind,
  count,
  description,
  href,
  hrefLabel = 'See all',
  action,
  as: Heading = 'h2',
  id,
  className,
}: {
  title: ReactNode
  kind?: string
  count?: number
  description?: ReactNode
  href?: string | null
  hrefLabel?: string
  action?: ReactNode
  as?: 'h2' | 'h3'
  id?: string
  className?: string
}) {
  return (
    <div className={cx('flex items-end justify-between gap-3', className)}>
      <div className="flex min-w-0 flex-col gap-0.5">
        {kind && <span className="text-overline font-bold uppercase text-muted">{kind}</span>}
        <Heading id={id} className="m-0 flex flex-wrap items-baseline gap-2 font-display text-heading font-bold text-ink sm:text-xl">
          {title}
          {typeof count === 'number' && <span className="font-sans text-small font-semibold text-muted tabular-nums">{count.toLocaleString()}</span>}
        </Heading>
        {description && <p className="m-0 text-small text-muted">{description}</p>}
      </div>
      {action}
      {href && (
        <Link
          href={href}
          aria-label={typeof title === 'string' ? `${hrefLabel}: ${title}` : undefined}
          className="flex min-h-11 flex-none items-center text-small font-semibold text-accent hover:text-accent-hover md:min-h-9"
        >
          {hrefLabel}
        </Link>
      )}
    </div>
  )
}
