import type { ReactNode } from 'react'
import { cx } from './cx'

// Plain-language empty state: what's missing, and what to do about it.
// Inline (inside a card) or standalone (a page with no results).
export function EmptyState({
  icon,
  title,
  body,
  action,
  variant = 'standalone',
  className,
}: {
  icon?: ReactNode
  title: string
  body?: ReactNode
  action?: ReactNode
  variant?: 'standalone' | 'inline'
  className?: string
}) {
  if (variant === 'inline') {
    return (
      <div className={cx('flex flex-col gap-1.5 px-4 py-5', className)}>
        <span className="text-body font-semibold text-ink">{title}</span>
        {body && <span className="text-small text-muted">{body}</span>}
        {action && <div className="mt-2">{action}</div>}
      </div>
    )
  }
  return (
    <div className={cx('flex flex-col items-center gap-2 rounded-card border border-dashed border-dash bg-sunken px-6 py-12 text-center', className)}>
      {icon && <div className="mb-1 text-muted [&>svg]:h-8 [&>svg]:w-8" aria-hidden="true">{icon}</div>}
      <h2 className="m-0 font-display text-heading font-bold text-ink">{title}</h2>
      {body && <p className="m-0 max-w-sm text-small text-muted">{body}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  )
}
