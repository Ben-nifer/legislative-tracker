import { describe, expect, it } from 'vitest'
import { officeLine } from './format'

describe('officeLine (review 3.3)', () => {
  it('names the district type by office', () => {
    expect(officeLine('U.S. Representative', '10')).toBe('U.S. Representative · Congressional District 10')
    expect(officeLine('State Senator', 26)).toBe('State Senator · State Senate District 26')
    expect(officeLine('Assembly Member', '74')).toBe('Assembly Member · Assembly District 74')
    expect(officeLine(null, '39')).toBe('Council Member · Council District 39')
  })

  it('never calls another office a council district', () => {
    expect(officeLine('Borough President', '3')).toBe('Borough President')
    expect(officeLine('U.S. Senator', null)).toBe('U.S. Senator')
  })
})
