import { describe, expect, it } from 'vitest'
import { activeNav, navItems } from './nav'

describe('app shell navigation', () => {
  it('has the four destinations in order', () => {
    expect(navItems(true).map((i) => i.label)).toEqual(['Home', 'Search', 'Watchlist', 'Council'])
  })

  it('sends guests to sign-in for the watchlist and brings them back', () => {
    expect(navItems(false).find((i) => i.key === 'watchlist')?.href).toBe('/login?next=/following')
    expect(navItems(true).find((i) => i.key === 'watchlist')?.href).toBe('/following')
  })

  it.each([
    ['/', 'home'],
    ['/section/topic%3Ahousing', 'home'],
    ['/legislation', 'search'],
    ['/legislation/int-0175-2026', 'search'],
    ['/trending', 'search'],
    ['/following', 'watchlist'],
    ['/bookmarks', 'watchlist'],
    ['/notifications', 'watchlist'],
    ['/council-members/justin-brannan', 'council'],
    ['/users/ana', null],
    ['/legislationx', null],
  ])('%s → %s', (path, key) => {
    expect(activeNav(path)).toBe(key)
  })
})
