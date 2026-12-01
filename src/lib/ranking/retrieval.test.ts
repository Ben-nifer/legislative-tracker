import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { RankingConfig } from './config'
import { RETRIEVAL_V3, lexicalText } from './retrieval'
import { type ItemFields, type TopicCandidate, applySponsorCap, nearDuplicateLookup, rankTopic, topicRelevance } from './score'

// Retrieval v3 (migration 030, docs/engineering/recs-eval-2026-12.md): adaptive floor,
// hybrid lexical gate, chip topic contrast, near-duplicate suppression.

const NOW = new Date('2026-12-01T12:00:00Z')

const v2: RankingConfig = {
  version: 2,
  weights: {
    importance: { stage: 30, cosponsors: 15, hearings: 10, engagement: 45 },
    widgets: {
      jurisdiction: { importance: 0.6, recency: 0.4 },
      topic: { relevance: 0.5, recency: 0.3, importance: 0.2 },
      politician: { importance: 0.6, recency: 0.4, cosponsor_multiplier: 0.6 },
    },
  },
  params: {
    similarity_floor: 0.3,
    similarity_ceiling: 0.6,
    recency_half_days: 14,
    upcoming_full_days: 7,
    upcoming_zero_days: 30,
    sponsor_cap: 2,
    topic_candidate_count: 300,
    neighborhood_min_items: 3,
    hearings_full_at: 2,
    engagement: {
      window_days: 30,
      action_weights: { stance: 3, comment: 2, save: 2, view: 0.2 },
      new_account_days: 7,
      new_account_multiplier: 0.25,
      guest_view_multiplier: 0.1,
      prior_weight: 10,
    },
    trending: { window_days: 7, gravity: 1.8, offset_hours: 2 },
    politician_weights: { bills_introduced_30d: 40, upcoming_events_14d: 35, recent_actions_30d: 25 },
  },
}
const v3: RankingConfig = { ...v2, version: 3, params: { ...v2.params, retrieval: RETRIEVAL_V3 } }

let n = 0
function item(overrides: Partial<ItemFields> = {}): ItemFields {
  n++
  return {
    id: `i${String(n).padStart(3, '0')}`,
    title: `Item ${n}`,
    itemType: 'bill',
    jurisdictionLevel: 'city',
    stage: 'in_committee',
    url: `https://example.org/${n}`,
    legislationId: null,
    lastActivityAt: '2026-11-01T00:00:00Z',
    nextEventAt: null,
    primarySponsorId: null,
    ...overrides,
  }
}
const cand = (similarity: number | null, extra: Partial<TopicCandidate> = {}): TopicCandidate => ({ item: item(), similarity, tagged: false, ...extra })
const kept = (cs: TopicCandidate[], config: RankingConfig, mode: 'chip' | 'interest' | 'interest_place') =>
  cs.filter((c) => topicRelevance(cs, config, mode).has(c))

describe('v2 behaviour is unchanged without params.retrieval', () => {
  it('keeps tagged items at relevance 1 and untagged ones above the fixed floor', () => {
    const cs = [cand(0.62), cand(0.29), cand(null, { tagged: true }), cand(0.31)]
    const rel = topicRelevance(cs, v2, 'interest')
    expect([...rel.values()]).toEqual([1, 1, expect.closeTo(0.0333, 3)])
    expect(rel.has(cs[1])).toBe(false)
  })
})

describe('typed interests (v3)', () => {
  it('drops vector-only candidates below the absolute floor: a phrase with no real match comes back empty', () => {
    // "high speed rail": best match 0.48, nothing in the corpus is about it
    const cs = [cand(0.479), cand(0.47), cand(0.45), cand(0.41)]
    expect(kept(cs, v3, 'interest')).toEqual([])
  })

  it('keeps only candidates within the relative margin of the best match', () => {
    const cs = [cand(0.64), cand(0.6), cand(0.53), cand(0.5)]
    expect(kept(cs, v3, 'interest').map((c) => c.similarity)).toEqual([0.64, 0.6, 0.53])
  })

  it('lets a lexical match in at a lower similarity, and boosts it (hybrid)', () => {
    const top = cand(0.62)
    const titleHit = cand(0.4, { lexical: { title: 1, all: 1 } })
    const summaryHit = cand(0.4, { lexical: { title: 0, all: 1 } })
    const partial = cand(0.4, { lexical: { title: 0.5, all: 0.5 } }) // "congestion" without "pricing"
    const tooFar = cand(0.3, { lexical: { title: 1, all: 1 } }) // below the lexical floor
    const rel = topicRelevance([top, titleHit, summaryHit, partial, tooFar], v3, 'interest')
    expect(rel.has(partial)).toBe(false)
    expect(rel.has(tooFar)).toBe(false)
    expect(rel.get(titleHit)).toBeCloseTo(RETRIEVAL_V3.interest.lexical_title_boost)
    expect(rel.get(summaryHit)).toBeCloseTo(RETRIEVAL_V3.interest.lexical_summary_boost)
  })

  it('uses the lower place floor inside a place filter', () => {
    const cs = [cand(0.39), cand(0.36)]
    expect(kept(cs, v3, 'interest')).toEqual([])
    expect(kept(cs, v3, 'interest_place')).toHaveLength(2)
  })
})

describe('topic chips (v3 topic contrast)', () => {
  it('drops mis-tagged items below the tagged contrast floor and ranks the rest by contrast', () => {
    const central = cand(0.8, { tagged: true, contrast: 0.09 })
    const peripheral = cand(0.7, { tagged: true, contrast: 0.03 })
    const misTagged = cand(0.65, { tagged: true, contrast: 0.01 })
    const rel = topicRelevance([central, peripheral, misTagged], v3, 'chip')
    expect(rel.has(misTagged)).toBe(false)
    expect(rel.get(central)!).toBeGreaterThan(rel.get(peripheral)!)
  })

  it('admits untagged items only near the best untagged contrast', () => {
    const tag = cand(0.8, { tagged: true, contrast: 0.08 })
    const best = cand(0.8, { contrast: 0.1 })
    const near = cand(0.8, { contrast: 0.075 })
    const far = cand(0.8, { contrast: 0.065 }) // above the floor but 0.035 behind the best
    const generic = cand(0.79, { contrast: 0.0 }) // close to every topic, e.g. a short hearing title
    expect(kept([tag, best, near, far, generic], v3, 'chip')).toEqual([tag, best, near])
  })

  it('widens the margin for a new topic with no tagged items yet', () => {
    const cs = [cand(0.8, { contrast: 0.1 }), cand(0.8, { contrast: 0.06 })]
    expect(kept(cs, v3, 'chip')).toHaveLength(2)
  })

  it('keeps a tagged item that has no vector yet, as v2 does', () => {
    const noVector = cand(null, { tagged: true, contrast: null })
    expect(topicRelevance([noVector], v3, 'chip').get(noVector)).toBe(1)
  })

  it('a generic item no longer outranks an on-topic one on recency alone', () => {
    const onTopic = cand(0.78, { tagged: true, contrast: 0.09, item: item({ lastActivityAt: '2026-06-01T00:00:00Z' }) })
    const genericHearing = cand(0.76, { contrast: 0.0, item: item({ itemType: 'hearing', nextEventAt: '2026-12-03T15:00:00Z' }) })
    const ctx = (config: RankingConfig) => ({ config, now: NOW, importance: () => 0 })
    expect(rankTopic([onTopic, genericHearing], ctx(v2), 'chip')[0].id).toBe(genericHearing.item.id)
    expect(rankTopic([onTopic, genericHearing], ctx(v3), 'chip').map((w) => w.id)).toEqual([onTopic.item.id])
  })
})

describe('near-duplicate suppression in the visible slots', () => {
  const ranked = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => ({ id, primarySponsorId: null }))

  it('pushes an item that near-duplicates a visible one below the fold, keeping order', () => {
    const dup = nearDuplicateLookup([{ a: 'b', b: 'a' }, { a: 'c', b: 'd' }])
    expect(applySponsorCap(ranked, 2, 5, dup).map((i) => i.id)).toEqual(['a', 'c', 'e', 'f', 'g', 'b', 'd'])
  })

  it('is a no-op without pairs', () => {
    expect(nearDuplicateLookup([])).toBeUndefined()
    expect(applySponsorCap(ranked, 2, 5, undefined).map((i) => i.id)).toEqual(ranked.map((i) => i.id))
  })
})

describe('neutrality (§6.2) in the v3 path', () => {
  it('never reads party, ideology or stance direction', () => {
    const forbidden = new Set(['party', 'ideology', 'stance', 'support_count', 'oppose_count', 'supportCount', 'opposeCount'])
    const guard = <T extends object>(o: T): T =>
      new Proxy(o, {
        get(target, prop, receiver) {
          if (typeof prop === 'string' && forbidden.has(prop)) throw new Error(`Ranking read forbidden field "${prop}"`)
          return Reflect.get(target, prop, receiver)
        },
      })
    const ctx = { config: v3, now: NOW, importance: () => 10 }
    const cs = () => [
      guard(cand(0.6, { item: guard(item()), lexical: guard({ title: 1, all: 1 }) })),
      guard(cand(0.5, { item: guard(item()), tagged: true, contrast: 0.07 })),
    ]
    expect(() => {
      rankTopic(cs(), ctx, 'interest')
      rankTopic(cs(), ctx, 'interest_place')
      rankTopic(cs(), ctx, 'chip')
    }).not.toThrow()
  })
})

describe('lexicalText', () => {
  it('drops words about laws, not about the subject', () => {
    expect(lexicalText('housing legislation')).toBe('housing')
    expect(lexicalText('nyc rent laws')).toBe('rent')
    expect(lexicalText('e bike batteries')).toBe('e bike batteries')
  })

  it('returns null when nothing specific is left', () => {
    expect(lexicalText('local law 97')).toBeNull()
    expect(lexicalText('legislation')).toBeNull()
  })
})

describe('migration 030 stores the same v3 parameters as RETRIEVAL_V3', () => {
  it('matches', () => {
    const sql = readFileSync(join(__dirname, '../../../supabase/migrations/030_retrieval_v3.sql'), 'utf8')
    const json = sql.match(/jsonb_build_object\('retrieval', '(\{[\s\S]*?\})'::jsonb\)/)
    expect(json).not.toBeNull()
    expect(JSON.parse(json![1])).toEqual(RETRIEVAL_V3)
  })
})
