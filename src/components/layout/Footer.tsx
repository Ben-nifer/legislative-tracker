import Link from 'next/link'
import Logo from './Logo'

const COLUMNS = [
  {
    title: 'Browse',
    links: [
      { href: '/legislation', label: 'Search legislation' },
      { href: '/trending', label: 'Trending' },
      { href: '/council-members', label: 'Council members' },
      { href: '/neighborhood', label: 'Neighborhoods' },
    ],
  },
  {
    title: 'About',
    links: [
      { href: '/about', label: 'About this site' },
      { href: '/feedback', label: 'Feedback' },
      { href: '/terms', label: 'Terms of service' },
      { href: 'https://github.com/Ben-nifer/legislative-tracker', label: 'GitHub', external: true },
    ],
  },
]

export default function Footer() {
  const year = new Date().getFullYear()
  return (
    <footer className="mt-auto border-t border-rule bg-surface">
      <div className="mx-auto grid max-w-[1280px] gap-8 px-4 py-10 sm:grid-cols-[1.4fr_1fr_1fr] sm:px-8">
        <div className="flex flex-col gap-2">
          <Logo />
          <p className="m-0 max-w-xs text-small text-muted">Follow what the New York City Council is doing, in plain language.</p>
        </div>
        {COLUMNS.map((col) => (
          <div key={col.title}>
            <h2 className="m-0 mb-2 text-overline font-bold uppercase text-muted">{col.title}</h2>
            <ul className="m-0 list-none p-0">
              {col.links.map((l) => (
                <li key={l.href}>
                  {'external' in l ? (
                    <a href={l.href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-small text-ink no-underline hover:text-accent md:min-h-8">
                      {l.label}
                    </a>
                  ) : (
                    <Link href={l.href} className="inline-flex min-h-11 items-center text-small text-ink no-underline hover:text-accent md:min-h-8">
                      {l.label}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-t border-divider">
        <p className="mx-auto my-0 max-w-[1280px] px-4 py-4 text-caption text-muted sm:px-8">
          Data from the{' '}
          <a href="https://legistar.council.nyc.gov" target="_blank" rel="noopener noreferrer" className="font-semibold text-accent underline-offset-2 hover:underline">
            NYC Council’s Legistar system
          </a>{' '}
          and NYC Open Data · © {year}
        </p>
      </div>
      {/* Keeps the last row clear of the fixed bottom tab bar on phones */}
      <div aria-hidden="true" className="h-[calc(var(--bottom-nav-h)+env(safe-area-inset-bottom))] md:hidden" />
    </footer>
  )
}
