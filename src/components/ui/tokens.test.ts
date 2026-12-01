import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { colors, contrastPairs, contrastRatio, type ColorToken } from './tokens'

const css = readFileSync(join(__dirname, '../../app/globals.css'), 'utf8')

// --color-<name>: #RRGGBB; declarations in globals.css
function cssColors(): Map<string, string> {
  const out = new Map<string, string>()
  for (const m of css.matchAll(/--color-([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) out.set(m[1], m[2].toUpperCase())
  return out
}

describe('design tokens', () => {
  it('computes WCAG contrast correctly', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5)
    expect(contrastRatio('#FFFFFF', '#FFFFFF')).toBeCloseTo(1, 5)
    expect(contrastRatio('#767676', '#FFFFFF')).toBeGreaterThan(4.5)
  })

  it('globals.css mirrors every token in tokens.ts', () => {
    const declared = cssColors()
    for (const [name, hex] of Object.entries(colors)) {
      expect(declared.get(name), `--color-${name}`).toBe(hex.toUpperCase())
    }
  })

  it('every documented text/background pair meets WCAG 2.2 AA', () => {
    const failures = contrastPairs
      .map((p) => ({ ...p, ratio: contrastRatio(colors[p.fg], colors[p.bg]) }))
      .filter((p) => p.ratio < p.min)
      .map((p) => `${p.fg} on ${p.bg}: ${p.ratio.toFixed(2)} < ${p.min} (${p.use})`)
    expect(failures).toEqual([])
  })

  it('documents a text pair for every semantic color', () => {
    const fgs = new Set<ColorToken>(contrastPairs.map((p) => p.fg))
    for (const s of ['success', 'danger', 'warning', 'info', 'accent', 'ink', 'muted', 'badge-ink'] as const) {
      expect(fgs.has(s), s).toBe(true)
    }
  })
})
