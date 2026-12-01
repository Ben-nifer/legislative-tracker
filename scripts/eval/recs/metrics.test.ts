import { describe, expect, it } from 'vitest'
import { dcg, junkAt, ndcgAt, precisionAt, queryMetrics, summarize } from './metrics'

describe('eval metrics', () => {
  const judged = { a: 2, b: 1, c: 0, d: 2 }

  it('nDCG@10 is 1 for the ideal order and lower otherwise', () => {
    expect(ndcgAt(['a', 'd', 'b', 'c'], judged)).toBeCloseTo(1)
    expect(ndcgAt(['c', 'b', 'a', 'd'], judged)!).toBeLessThan(0.8)
    expect(dcg([2, 1], 10)).toBeCloseTo(3 + 1 / Math.log2(3))
  })

  it('treats unjudged items as 0 and is null when nothing is relevant', () => {
    expect(ndcgAt(['x', 'y'], judged)).toBe(0)
    expect(ndcgAt(['x'], { x: 0 })).toBeNull()
  })

  it('P@5 counts grade ≥ 1 over five slots; junk counts grade 0 and unjudged in what is shown', () => {
    expect(precisionAt(['a', 'b', 'c'], judged)).toBeCloseTo(2 / 5)
    expect(junkAt(['a', 'c', 'x'], judged)).toBe(2)
    expect(junkAt([], judged)).toBe(0)
  })

  it('a no-match query is correct with at most one junk item visible', () => {
    const empty = queryMetrics([], { x: 0 })
    const noisy = queryMetrics(['x', 'y'], { x: 0, y: 0 })
    const s = summarize([
      { m: empty, noMatch: true },
      { m: noisy, noMatch: true },
      { m: queryMetrics(['a'], judged), noMatch: false },
    ])
    expect(s.noMatchCorrect).toBe(0.5)
    expect(s.junk5).toBe(2)
  })

  it('counts near-duplicate pairs among the visible five', () => {
    const m = queryMetrics(['a', 'b', 'c'], judged, (x, y) => (x === 'a' && y === 'b') || (x === 'b' && y === 'a'))
    expect(m.dupPairs5).toBe(1)
  })
})
