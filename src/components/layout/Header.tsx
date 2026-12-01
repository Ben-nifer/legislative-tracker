import Link from 'next/link'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import NotificationBell from '@/components/notifications/NotificationBell'
import { buttonClasses } from '@/components/ui/Button'
import UserMenu from './UserMenu'
import Logo from './Logo'
import { BottomTabBar, HeaderNav } from './NavLinks'

// The app shell's header on every page (design export's civic header, made
// app-wide in sprint 2026-12, decision M1): logo, Home / Search / Watchlist /
// Council, notifications and the account menu. Below 768 px the four
// destinations move to the bottom tab bar, so the header is one row: logo,
// bell, avatar.
export default async function Header() {
  const supabase = await createServerSupabaseClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  let profile: { display_name: string; username: string; avatar_url: string | null } | null = null
  if (user) {
    const { data } = await supabase.from('user_profiles').select('display_name, username, avatar_url').eq('id', user.id).maybeSingle()
    profile = data
  }
  const signedIn = !!user

  return (
    <>
      <a
        href="#content"
        className="sr-only z-50 rounded-full bg-accent px-4 py-2 font-semibold text-on-accent focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-40 border-b border-rule bg-surface">
        <div className="mx-auto flex h-[var(--header-h)] max-w-[1280px] items-center gap-6 px-4 sm:px-8">
          <Link href="/" className="flex min-h-11 min-w-0 items-center rounded-tile no-underline">
            <Logo />
            <span className="sr-only">, home</span>
          </Link>
          <HeaderNav signedIn={signedIn} />
          <div className="ml-auto flex flex-none items-center gap-1">
            {user && profile && <NotificationBell />}
            {user && profile ? (
              <UserMenu displayName={profile.display_name} username={profile.username} avatarUrl={profile.avatar_url ?? null} />
            ) : (
              <Link href="/login" className={buttonClasses({ variant: 'primary', size: 'sm' })}>
                Sign in
              </Link>
            )}
          </div>
        </div>
      </header>
      {/* Fixed to the viewport bottom; rendered here so it shares the header's
          session read. The footer reserves its height. */}
      <BottomTabBar signedIn={signedIn} />
    </>
  )
}
