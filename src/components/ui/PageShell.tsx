import Link from 'next/link'
import type { ReactNode } from 'react'
import { ChevronLeft } from 'lucide-react'
import { cx } from './cx'

// Page width + gutters. 16 px gutters on phones, 32 px from sm.
const WIDTHS = {
  narrow: 'max-w-3xl', // reading pages: detail, settings, notifications
  default: 'max-w-5xl', // lists with a sidebar-free layout
  wide: 'max-w-[1280px]', // home, grids
} as const

export function Container({ width = 'default', className, children }: { width?: keyof typeof WIDTHS; className?: string; children: ReactNode }) {
  return <div className={cx('mx-auto w-full px-4 sm:px-8', WIDTHS[width], className)}>{children}</div>
}

// <main> for a page: container + vertical rhythm. Pages render inside the app
// shell (header, bottom tabs, footer) from the root layout.
export function PageShell({
  width = 'default',
  className,
  children,
}: {
  width?: keyof typeof WIDTHS
  className?: string
  children: ReactNode
}) {
  return (
    <main id="main" className={cx('mx-auto flex w-full flex-col gap-6 px-4 pt-6 pb-12 sm:px-8 sm:pt-8', WIDTHS[width], className)}>
      {children}
    </main>
  )
}

// Page title block: optional back link and kind label, the h1, a description
// and actions (wrap below the title on phones).
export function PageHeader({
  title,
  kind,
  description,
  back,
  actions,
  children,
}: {
  title: ReactNode
  kind?: ReactNode
  description?: ReactNode
  back?: { href: string; label: string }
  actions?: ReactNode
  children?: ReactNode
}) {
  return (
    <header className="flex flex-col gap-3">
      {back && (
        <Link href={back.href} className="-ml-1 inline-flex min-h-11 w-fit items-center gap-1 text-small font-semibold text-accent hover:text-accent-hover md:min-h-8">
          <ChevronLeft size={16} aria-hidden="true" />
          {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          {kind && <span className="text-overline font-bold uppercase text-muted">{kind}</span>}
          <h1 className="m-0 font-display text-display-sm font-bold text-ink sm:text-display">{title}</h1>
          {description && <p className="m-0 max-w-2xl text-body text-muted sm:text-base">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </header>
  )
}
