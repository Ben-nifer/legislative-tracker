// The app's four destinations, shared by the header nav (≥ 768 px) and the
// bottom tab bar (< 768 px). Watchlist needs an account; guests go to sign-in
// and come back.

export type NavKey = 'home' | 'search' | 'watchlist' | 'council'

export interface NavItem {
  key: NavKey
  label: string
  href: string
}

export function navItems(signedIn: boolean): NavItem[] {
  return [
    { key: 'home', label: 'Home', href: '/' },
    { key: 'search', label: 'Search', href: '/legislation' },
    { key: 'watchlist', label: 'Watchlist', href: signedIn ? '/following' : '/login?next=/following' },
    { key: 'council', label: 'Council', href: '/council-members' },
  ]
}

// Which destination a path belongs to (for aria-current and the active style)
export function activeNav(pathname: string): NavKey | null {
  if (pathname === '/' || pathname.startsWith('/section/')) return 'home'
  if (/^\/(legislation|search|trending|proposals|neighborhood)(\/|$)/.test(pathname)) return 'search'
  if (/^\/(following|bookmarks|followers|notifications)(\/|$)/.test(pathname)) return 'watchlist'
  if (pathname.startsWith('/council-members')) return 'council'
  return null
}
