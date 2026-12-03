import { describe, expect, it } from 'vitest'
import { contextLabel, itemHref, stageMetaFrom, statusLabel, typeLabel } from './display'
import { previewCountLabel } from './announce'
import { contextFromGuest } from './context'
import { isPopular } from './getFeed'
import { impressionRows } from './impressions'
import type { FeedWidget } from './types'

// Thursday 2026-11-19, noon in New York
const NOW = new Date('2026-11-19T17:00:00Z')

describe('card labels', () => {
  it('names types and stages in plain words', () => {
    expect(typeLabel('bill')).toBe('Bill')
    expect(typeLabel('announcement')).toBe('Agency notice')
    expect(statusLabel('passed_committee', 'bill')).toBe('Headed to a full vote')
    expect(statusLabel('hearing_scheduled', 'hearing')).toBe('Upcoming')
    expect(statusLabel(null, 'bill')).toBe('Update')
  })

  it('says Adopted for resolutions and Enacted only for NYC bills (brief §1.6)', () => {
    expect(statusLabel('enacted', 'resolution')).toBe('Adopted')
    expect(statusLabel('enacted', 'resolution', 'state')).toBe('Adopted')
    expect(statusLabel('enacted', 'bill')).toBe('Enacted')
    expect(statusLabel('enacted', 'bill', 'neighborhood')).toBe('Enacted')
    expect(statusLabel('enacted', 'bill', 'state')).toBe('Became law')
    expect(statusLabel('enacted', 'bill', 'federal')).toBe('Became law')
  })

  it('names the next step by level: Mayor, Governor or President', () => {
    expect(statusLabel('passed_chamber', 'bill')).toBe('Awaiting the Mayor')
    expect(statusLabel('passed_chamber', 'bill', 'state')).toBe('Passed a full vote')
    expect(statusLabel('passed_chamber', 'bill', 'state', { chambersPassed: ['senate'] })).toBe('Passed the Senate')
    expect(statusLabel('passed_chamber', 'bill', 'state', { chambersPassed: ['assembly'] })).toBe('Passed the Assembly')
    expect(statusLabel('passed_chamber', 'bill', 'state', { chambersPassed: ['senate', 'assembly'] })).toBe('Passed both houses')
    expect(statusLabel('passed_chamber', 'bill', 'state', { chambersPassed: ['senate', 'assembly'], atExecutive: true })).toBe('Awaiting the Governor')
    expect(statusLabel('passed_chamber', 'bill', 'federal', { chambersPassed: ['house'] })).toBe('Passed the House')
    expect(statusLabel('passed_chamber', 'bill', 'federal', { chambersPassed: ['house', 'senate'] })).toBe('Passed Congress')
    expect(statusLabel('passed_chamber', 'bill', 'federal', { atExecutive: true })).toBe('Awaiting the President')
    for (const level of ['state', 'federal']) {
      for (const stage of ['introduced', 'in_committee', 'hearing_scheduled', 'passed_committee', 'passed_chamber', 'enacted', 'vetoed', 'dead']) {
        expect(statusLabel(stage, 'bill', level)).not.toMatch(/Mayor|Council/)
      }
    }
  })

  it('words scheduled committee action by level', () => {
    expect(statusLabel('hearing_scheduled', 'bill')).toBe('Hearing scheduled')
    expect(statusLabel('hearing_scheduled', 'bill', 'state')).toBe('Committee vote scheduled')
    expect(statusLabel('hearing_scheduled', 'bill', 'federal')).toBe('Committee meeting scheduled')
    expect(statusLabel('dead', 'bill', 'federal')).toBe('Closed')
  })

  it('says why a closed item closed (review 2.6)', () => {
    expect(statusLabel('dead', 'bill', 'state', { deadReason: 'session_ended' })).toBe('Session ended')
    expect(statusLabel('dead', 'bill', 'federal', { deadReason: 'congress_ended' })).toBe('Session ended')
    expect(statusLabel('dead', 'bill', 'state', { deadReason: 'did_not_pass' })).toBe('Did not pass')
    expect(statusLabel('dead', 'bill', 'city', { deadReason: 'withdrawn' })).toBe('Withdrawn')
    expect(statusLabel('dead', 'bill', 'state', { deadReason: 'something_new' })).toBe('Closed')
  })

  it('words constitutional amendments (review 4.7)', () => {
    expect(statusLabel('passed_chamber', 'bill', 'federal', { chambersPassed: ['house', 'senate'], sentToStates: true })).toBe('Sent to the states')
    expect(
      statusLabel('passed_chamber', 'bill', 'state', { chambersPassed: ['senate', 'assembly'], constitutionalAmendment: true })
    ).toBe('Passed both houses (1st of 2 votes)')
  })

  it('reads stage metadata from content_items.metadata', () => {
    expect(stageMetaFrom(null)).toBeUndefined()
    expect(stageMetaFrom({ legistar_id: 1 })).toBeUndefined()
    expect(stageMetaFrom({ chambers_passed: [], at_executive: false })).toBeUndefined()
    expect(
      stageMetaFrom({ chambers_passed: ['senate', 3], at_executive: true, dead_reason: 'withdrawn', sent_to_states: true, constitutional_amendment: true })
    ).toEqual({ chambersPassed: ['senate'], atExecutive: true, deadReason: 'withdrawn', sentToStates: true, constitutionalAmendment: true })
  })

  it('says which body passed it in the context label', () => {
    const passed = (jurisdictionLevel: string) => ({ itemType: 'bill', stage: 'passed_chamber', nextEventAt: null, jurisdictionLevel })
    expect(contextLabel(passed('city'), NOW)).toBe('Passed the Council')
    expect(contextLabel(passed('state'), NOW, { chambersPassed: ['senate', 'assembly'] })).toBe('Passed both houses')
    expect(contextLabel(passed('federal'), NOW, { chambersPassed: ['house', 'senate'] })).toBe('Passed Congress')
    expect(contextLabel(passed('federal'), NOW)).toBe('Passed a full vote')
  })

  it('labels upcoming hearings by New York day', () => {
    const item = (nextEventAt: string | null, stage: string | null = 'hearing_scheduled') => ({ itemType: 'bill', stage, nextEventAt })
    expect(contextLabel(item('2026-11-19T22:00:00Z'), NOW)).toBe('Hearing today')
    expect(contextLabel(item('2026-11-24T17:00:00Z'), NOW)).toBe('Hearing Tuesday')
    expect(contextLabel(item('2026-12-02T17:00:00Z'), NOW)).toBe('Hearing Dec 2')
  })

  it('falls back to stage milestones, and is empty otherwise', () => {
    expect(contextLabel({ itemType: 'bill', stage: 'passed_committee', nextEventAt: null }, NOW)).toBe('Passed committee')
    expect(contextLabel({ itemType: 'bill', stage: 'in_committee', nextEventAt: null }, NOW)).toBeNull()
  })

  it('links to the item page when the item is legislation', () => {
    expect(itemHref({ legislationSlug: 'int-0212-2026', url: 'https://legistar' })).toBe('/legislation/int-0212-2026')
    expect(itemHref({ legislationSlug: null, url: 'https://example.org/x' })).toBe('https://example.org/x')
  })
})

describe('preview count label', () => {
  const widget = (title: string, items: number): FeedWidget => ({
    key: title,
    kind: 'jurisdiction',
    title,
    items: Array.from({ length: items }, (_, i) => ({
      id: `${title}${i}`,
      typeLabel: 'Bill',
      statusLabel: 'Introduced',
      title: 't',
      label: null,
      personal: false,
      href: '/',
      isNew: false,
    })),
    total: items,
    comingSoon: null,
    nearby: null,
  })

  it('announces the section that was just added', () => {
    const feed = { popular: false, widgets: [widget('New York City', 3), widget('Park Slope', 3)], added: { titles: ['New York City'], items: 3 } }
    expect(previewCountLabel(feed, { announceAdded: true })).toBe('Added 3 items from New York City · 2 sections · 6 items')
  })

  it('says when an added section is coming soon', () => {
    const feed = { popular: false, widgets: [widget('housing · California', 0)], added: { titles: ['housing · California'], items: 0 } }
    expect(previewCountLabel(feed, { announceAdded: true })).toBe('Added housing · California (coming soon) · 1 section · 0 items')
  })

  it('reads as popular with nothing selected', () => {
    const feed = { popular: true, widgets: [widget('New York City', 3)], added: { titles: [], items: 0 } }
    expect(previewCountLabel(feed, { announceAdded: true })).toBe("Showing what's popular · 3 items")
  })
})

describe('feed context', () => {
  it('maps the guest cookie, chips before typed interests', () => {
    const ctx = contextFromGuest({
      v: 1,
      places: [{ type: 'council_district', id: '39' }],
      jurisdictions: [{ type: 'city', id: 'nyc' }],
      legislatorIds: [],
      topicIds: ['00000000-0000-4000-8000-000000000001'],
      interests: [{ phrase: 'bike lanes', display: 'Bike lanes' }],
    })
    expect(ctx.jurisdictions).toEqual([{ type: 'city', id: 'nyc' }])
    expect(ctx.topics).toEqual([
      { kind: 'topic', id: '00000000-0000-4000-8000-000000000001' },
      { kind: 'interest', phrase: 'bike lanes', display: 'Bike lanes' },
    ])
  })

  it('treats resolved places alone as nothing selected', () => {
    const ctx = contextFromGuest({ v: 1, places: [{ type: 'council_district', id: '39' }], jurisdictions: [], legislatorIds: [], topicIds: [], interests: [] })
    expect(isPopular(ctx)).toBe(true)
    expect(isPopular(contextFromGuest(null))).toBe(true)
  })
})

describe('impression rows', () => {
  const widgets = [
    {
      key: 'jurisdiction:city',
      configVersion: 2,
      items: [
        { id: 'a', score: 0.9, signals: { importance: 0.8, recency: 1 }, label: 'Hearing Thursday', isNew: false },
        { id: 'b', score: 0.7, signals: { importance: 0.5 }, label: null, isNew: true },
      ],
    },
    { key: 'tracked', configVersion: null, items: [{ id: 'c', score: 0, signals: {}, label: null, isNew: true }] },
  ]
  const log = { surface: 'home' as const, sessionId: 'sid123', userId: null }

  it('logs every item with its 1-based position, score and weights version', () => {
    const rows = impressionRows(widgets, log, false)
    expect(rows).toHaveLength(3)
    expect(rows[0]).toMatchObject({ widget: 'jurisdiction:city', content_item_id: 'a', position: 1, score: 0.9, reason: 'Hearing Thursday', config_version: 2, session_id: 'sid123' })
    expect(rows[1].position).toBe(2)
    expect(rows[2]).toMatchObject({ widget: 'tracked', position: 1, config_version: null })
  })

  it('logs only newly shown items on a preview refresh', () => {
    const preview = { ...log, surface: 'onboarding_preview' as const, onlyNew: true }
    expect(impressionRows(widgets, preview, true).map((r) => r.content_item_id)).toEqual(['b', 'c'])
    expect(impressionRows(widgets, preview, false)).toHaveLength(3) // first load: everything is new
  })
})
