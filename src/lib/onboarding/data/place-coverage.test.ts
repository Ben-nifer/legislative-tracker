import { describe, expect, it } from 'vitest'
import { isPlaceCovered, placeCoverageLevel, type Coverage } from './coverage'

const none: Coverage = { federal: false, state: false, city: true, neighborhood: true }
const all: Coverage = { federal: true, state: true, city: true, neighborhood: true }

describe('placeCoverageLevel', () => {
  it('ties federal and congressional places to the federal level', () => {
    expect(placeCoverageLevel('federal', 'us')).toBe('federal')
    expect(placeCoverageLevel('congressional', '10')).toBe('federal')
  })

  it('ties New York State and its legislative districts to the state level', () => {
    expect(placeCoverageLevel('state', 'NY')).toBe('state')
    expect(placeCoverageLevel('state_senate', '59')).toBe('state')
    expect(placeCoverageLevel('assembly', '74')).toBe('state')
  })

  it('leaves other states and city places on their stored flag', () => {
    expect(placeCoverageLevel('state', 'CA')).toBeNull()
    expect(placeCoverageLevel('borough', 'BK')).toBeNull()
    expect(placeCoverageLevel('neighborhood', 'BK0601')).toBeNull()
  })
})

describe('isPlaceCovered', () => {
  it('follows the level once its content is live, whatever the stored flag says', () => {
    expect(isPlaceCovered({ type: 'federal', id: 'us', covered: false }, all)).toBe(true)
    expect(isPlaceCovered({ type: 'state', id: 'NY', covered: false }, all)).toBe(true)
    expect(isPlaceCovered({ type: 'assembly', id: '74', covered: false }, all)).toBe(true)
  })

  it('shows "Coming soon" again if the level goes dark', () => {
    expect(isPlaceCovered({ type: 'federal', id: 'us', covered: true }, none)).toBe(false)
    expect(isPlaceCovered({ type: 'state', id: 'NY', covered: true }, none)).toBe(false)
  })

  it('never covers states we have no source for', () => {
    expect(isPlaceCovered({ type: 'state', id: 'CA', covered: false }, all)).toBe(false)
  })

  it('keeps the stored flag for city places', () => {
    expect(isPlaceCovered({ type: 'borough', id: 'BK', covered: true }, none)).toBe(true)
  })
})
