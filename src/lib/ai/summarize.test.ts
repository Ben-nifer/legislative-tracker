import { describe, expect, it, vi } from 'vitest'

vi.mock('@anthropic-ai/sdk', () => ({ default: class {} }))
const { summaryPrompt } = await import('./summarize')

const topics = [{ name: 'Housing', slug: 'housing' }]

describe('summaryPrompt', () => {
  it('keeps the Council prompt unchanged: 1–3 topics', () => {
    const p = summaryPrompt('Title: X', topics)
    expect(p).toContain('Summarize this NYC Council legislation')
    expect(p).toContain('Pick 1–3 topics from this list only:\n- Housing (slug: housing)')
  })

  it('lets state and federal items have no topic (review 4.6)', () => {
    for (const level of ['state', 'federal'] as const) {
      expect(summaryPrompt('Title: X', topics, level)).toContain('Pick 0–3 topics from this list only. Pick none if no topic fits.')
    }
    expect(summaryPrompt('Title: X', topics, 'state')).toContain('New York State Legislature')
    expect(summaryPrompt('Title: X', topics, 'federal')).toContain('U.S. Congress')
  })
})
