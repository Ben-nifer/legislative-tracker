'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Home, Landmark, Search, Bookmark } from 'lucide-react'
import { cx } from '@/components/ui/cx'
import { activeNav, navItems, type NavKey } from './nav'

const ICONS: Record<NavKey, typeof Home> = {
  home: Home,
  search: Search,
  watchlist: Bookmark,
  council: Landmark,
}

// Header nav, ≥ 768 px: underlined active item, as in the design export
export function HeaderNav({ signedIn }: { signedIn: boolean }) {
  const active = activeNav(usePathname())
  return (
    <nav aria-label="Main" className="hidden md:block">
      <ul className="m-0 flex list-none items-center gap-1 p-0">
        {navItems(signedIn).map((item) => {
          const on = item.key === active
          return (
            <li key={item.key}>
              <Link
                href={item.href}
                aria-current={on ? 'page' : undefined}
                className={cx(
                  'inline-flex min-h-11 items-center border-b-2 px-3 text-body font-semibold no-underline transition-colors',
                  on ? 'border-accent text-ink' : 'border-transparent text-muted hover:text-ink'
                )}
              >
                {item.label}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

// Bottom tab bar, < 768 px. Fixed; the footer's spacer keeps content clear of it.
export function BottomTabBar({ signedIn }: { signedIn: boolean }) {
  const active = activeNav(usePathname())
  return (
    <>
      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-rule bg-surface pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <ul className="m-0 grid h-[var(--bottom-nav-h)] list-none grid-cols-4 p-0">
          {navItems(signedIn).map((item) => {
            const on = item.key === active
            const Icon = ICONS[item.key]
            return (
              <li key={item.key} className="flex">
                <Link
                  href={item.href}
                  aria-current={on ? 'page' : undefined}
                  className={cx(
                    'flex flex-1 flex-col items-center justify-center gap-0.5 text-caption font-semibold no-underline',
                    on ? 'text-accent' : 'text-muted hover:text-ink'
                  )}
                >
                  <span className={cx('flex h-7 w-12 items-center justify-center rounded-full', on && 'bg-accent-soft')}>
                    <Icon size={20} strokeWidth={on ? 2.4 : 2} aria-hidden="true" />
                  </span>
                  {item.label}
                </Link>
              </li>
            )
          })}
        </ul>
      </nav>
    </>
  )
}
