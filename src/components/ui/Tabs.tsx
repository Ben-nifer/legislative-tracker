import Link from 'next/link'
import type { ReactNode } from 'react'
import { cx } from './cx'

// Navigation tabs (each tab is a URL). Underlined like the header nav.
// Scrolls horizontally inside itself on narrow screens, never the page.
export function Tabs({
  items,
  label,
  className,
}: {
  items: { href: string; label: ReactNode; current?: boolean; count?: number }[]
  label: string
  className?: string
}) {
  return (
    <nav aria-label={label} className={cx('-mx-4 min-w-0 overflow-x-auto px-4 sm:mx-0 sm:px-0', className)}>
      <ul className="m-0 flex min-w-max list-none gap-1 border-b border-line p-0">
        {items.map((t) => (
          <li key={t.href}>
            <Link
              href={t.href}
              aria-current={t.current ? 'page' : undefined}
              scroll={false}
              className={cx(
                '-mb-px inline-flex min-h-11 items-center gap-1.5 border-b-2 px-3 text-small font-semibold no-underline transition-colors',
                t.current ? 'border-accent text-ink' : 'border-transparent text-muted hover:text-ink'
              )}
            >
              {t.label}
              {typeof t.count === 'number' && <span className="rounded-full bg-pill px-1.5 text-caption text-muted tabular-nums">{t.count}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}

// In-page choice between a few options (sort orders, filters). Buttons with
// aria-pressed; the caller owns the state.
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  label,
  className,
}: {
  options: { value: T; label: ReactNode }[]
  value: T
  onChange: (value: T) => void
  label: string
  className?: string
}) {
  return (
    <div role="group" aria-label={label} className={cx('-mx-4 min-w-0 overflow-x-auto px-4 sm:mx-0 sm:px-0', className)}>
      <div className="inline-flex min-w-max gap-1 rounded-full bg-pill p-1">
        {options.map((o) => {
          const on = o.value === value
          return (
            <button
              key={o.value}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(o.value)}
              className={cx(
                'inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-small font-semibold transition-colors md:min-h-8',
                on ? 'bg-surface text-ink shadow-card' : 'text-muted hover:text-ink'
              )}
            >
              {o.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}
