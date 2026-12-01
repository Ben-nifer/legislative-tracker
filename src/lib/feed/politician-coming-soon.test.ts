import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getFeed, politicianComingSoon } from './getFeed'

// A4: a followed state/federal politician shows "Coming soon" while their level
// has no content, and a normal section once it does (sprint 2026-12, M2).

const STATE_REP = '00000000-0000-4000-8000-0000000000a1'
const COUNCIL = '00000000-0000-4000-8000-0000000000a2'

// Minimal PostgREST stand-in: every chain resolves to the table's rows
function fakeService(tables: Record<string, unknown[]>, coverageRows: { level: string; live: boolean }[]): SupabaseClient {
  const builder = (rows: unknown[]) => {
    const b: Record<string, unknown> = {}
    for (const m of ['select', 'in', 'eq', 'order', 'limit', 'range', 'not', 'is']) b[m] = () => b
    b.maybeSingle = () => Promise.resolve({ data: rows[0] ?? null, error: null })
    b.then = (resolve: (v: unknown) => unknown) => resolve({ data: rows, error: null })
    return b
  }
  return {
    from: (table: string) => builder(tables[table] ?? []),
    rpc: (name: string) => Promise.resolve({ data: name === 'coverage_levels' ? coverageRows : [], error: null }),
  } as unknown as SupabaseClient
}

const legislators = [
  { id: STATE_REP, full_name: 'Andrew Gounardes', title: 'State Senator', legislatures: { level: 'state' } },
  { id: COUNCIL, full_name: 'Shahana Hanif', title: 'Council Member', legislatures: { level: 'city' } },
]
const item = { id: 'i1', title: 'A bill', itemType: 'bill', stage: 'in_committee', url: 'https://x', legislationId: null, nextEventAt: null, score: 1, signals: {} }
const widgetCache = [{ widget_key: `politician:${COUNCIL}`, items: [item], config_version: 3 }]
const ctx = { userId: null, jurisdictions: [], topics: [], legislatorIds: [STATE_REP, COUNCIL] }

afterEach(() => vi.useRealTimers())

describe('politician sections by coverage', () => {
  it('maps levels to the brief’s "We don’t cover … yet" places', () => {
    expect(politicianComingSoon('state', { state: false, federal: false })).toEqual({ place: 'the State Legislature' })
    expect(politicianComingSoon('federal', { state: false, federal: false })).toEqual({ place: 'Congress' })
    expect(politicianComingSoon('federal', { state: false, federal: true })).toBeNull()
    expect(politicianComingSoon('city', { state: false, federal: false })).toBeNull()
    expect(politicianComingSoon('municipal', { state: false, federal: false })).toBeNull() // live NYC row
    expect(politicianComingSoon(null, { state: false, federal: false })).toBeNull()
  })

  it('no state content: the state rep’s section is "Coming soon", never an empty box', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-01T12:00:00Z') })
    const service = fakeService({ legislators, widget_cache: widgetCache }, [
      { level: 'state', live: false },
      { level: 'city', live: true },
    ])
    const feed = await getFeed(service, ctx, { size: 3 })
    const state = feed.widgets.find((w) => w.key === `politician:${STATE_REP}`)!
    expect(state.comingSoon).toEqual({ place: 'the State Legislature' })
    expect(state.items).toEqual([])
    expect(state.title).toBe('Andrew Gounardes · State Senator')
    const council = feed.widgets.find((w) => w.key === `politician:${COUNCIL}`)!
    expect(council.comingSoon).toBeNull()
    expect(council.items).toHaveLength(1)
  })

  it('state content live: the same section becomes a normal one', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-01T13:00:00Z') }) // past the coverage cache
    const live = [{ ...widgetCache[0], widget_key: `politician:${STATE_REP}` }]
    const service = fakeService({ legislators, widget_cache: live }, [
      { level: 'state', live: true },
      { level: 'city', live: true },
    ])
    const feed = await getFeed(service, ctx, { size: 3 })
    const state = feed.widgets.find((w) => w.key === `politician:${STATE_REP}`)!
    expect(state.comingSoon).toBeNull()
    expect(state.items.map((i) => i.id)).toEqual(['i1'])
  })
})
