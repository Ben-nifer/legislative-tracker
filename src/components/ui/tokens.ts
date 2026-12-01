// Single source of truth for the civic design system's colors
// (docs/design-system.md). src/app/globals.css mirrors these values in its
// @theme block; tokens.test.ts fails if the two drift apart or if a documented
// text/background pair drops below WCAG 2.2 AA.
//
// Base palette from the design export (onboarding-build-planv1.1.md §7,
// design/civic-app-onboarding.html). Semantic colors re-derive the old stance
// and status colors (CLAUDE.md: support emerald, oppose red, neutral amber,
// watching blue) for a light theme.

export const colors = {
  // Surfaces
  canvas: '#F6F5F1', // page background
  surface: '#FFFFFF', // cards, header, sheets
  sunken: '#F1EFEA', // coming-soon and empty panels, inset areas
  pill: '#ECEAE4', // neutral pill / chip background

  // Text
  ink: '#15171C', // primary text and headings
  muted: '#4A4F5A', // secondary text (never lighter than this for text)

  // Lines
  line: '#DAD8D1', // card and section borders (decorative)
  'line-strong': '#8C8A82', // form-control borders (≥ 3:1, WCAG 1.4.11)
  divider: '#ECEAE4', // rows inside a card
  rule: '#E3E1DA', // header bottom rule
  dash: '#C9C6BD', // dashed "coming soon" borders

  // Brand
  accent: '#0B6B5D', // primary actions, links, focus ring, active nav
  'accent-hover': '#08544A',
  'accent-soft': '#E3F0EC', // selected / highlighted backgrounds
  'accent-soft-hover': '#D3E8E1',
  'on-accent': '#FFFFFF', // text on accent and on every solid semantic color

  // Context-label badge (design export)
  'badge-bg': '#FBEBDD',
  'badge-ink': '#9A4A0C',

  // Semantic: support · enacted
  success: '#166534',
  'success-soft': '#E7F5EC',
  'success-line': '#9ED1B0',
  // Semantic: oppose · vetoed / failed
  danger: '#B42318',
  'danger-hover': '#912018',
  'danger-soft': '#FDECEA',
  'danger-line': '#F2B8B2',
  // Semantic: neutral stance · in committee
  warning: '#8A5300',
  'warning-soft': '#FDF3DC',
  'warning-line': '#EBC77E',
  // Semantic: watching · hearing scheduled
  info: '#1D4ED8',
  'info-soft': '#E8EFFD',
  'info-line': '#AFC4F4',
} as const

export type ColorToken = keyof typeof colors

// Every text-on-background pair the system documents. `min` is the WCAG 2.2 AA
// threshold: 4.5 for text, 3 for non-text UI (focus ring, control borders).
export const contrastPairs: { fg: ColorToken; bg: ColorToken; min: 4.5 | 3; use: string }[] = [
  // Body text on every surface
  ...(['canvas', 'surface', 'sunken', 'pill', 'accent-soft'] as const).flatMap((bg) => [
    { fg: 'ink' as const, bg, min: 4.5 as const, use: 'Primary text' },
    { fg: 'muted' as const, bg, min: 4.5 as const, use: 'Secondary text' },
  ]),
  { fg: 'muted', bg: 'divider', min: 4.5, use: 'Secondary text on a divider-colored chip' },
  // Links and accent text
  { fg: 'accent', bg: 'canvas', min: 4.5, use: 'Links on the page background' },
  { fg: 'accent', bg: 'surface', min: 4.5, use: 'Links in cards' },
  { fg: 'accent', bg: 'accent-soft', min: 4.5, use: 'Selected chip / soft accent button' },
  { fg: 'accent-hover', bg: 'surface', min: 4.5, use: 'Hovered link' },
  { fg: 'on-accent', bg: 'accent', min: 4.5, use: 'Primary button' },
  { fg: 'on-accent', bg: 'accent-hover', min: 4.5, use: 'Primary button (hover)' },
  { fg: 'on-accent', bg: 'ink', min: 4.5, use: 'Coach mark / tooltip' },
  { fg: 'accent', bg: 'accent-soft-hover', min: 4.5, use: 'Soft button (hover)' },
  { fg: 'on-accent', bg: 'danger-hover', min: 4.5, use: 'Danger button (hover)' },
  // Context badge
  { fg: 'badge-ink', bg: 'badge-bg', min: 4.5, use: 'Context badge' },
  { fg: 'badge-ink', bg: 'surface', min: 4.5, use: 'Context label in a card' },
  // Semantic: tinted pill (ink on soft), text on white, and solid fill
  ...(['success', 'danger', 'warning', 'info'] as const).flatMap((s) => [
    { fg: s, bg: `${s}-soft` as ColorToken, min: 4.5 as const, use: `${s} pill / pressed stance button` },
    { fg: s, bg: 'surface' as const, min: 4.5 as const, use: `${s} text or count in a card` },
    { fg: s, bg: 'canvas' as const, min: 4.5 as const, use: `${s} text on the page` },
    { fg: 'on-accent' as const, bg: s, min: 4.5 as const, use: `Solid ${s} button` },
  ]),
  // Non-text UI (WCAG 1.4.11)
  { fg: 'accent', bg: 'canvas', min: 3, use: 'Focus ring on the page' },
  { fg: 'accent', bg: 'surface', min: 3, use: 'Focus ring in a card' },
  { fg: 'line-strong', bg: 'surface', min: 3, use: 'Input / select border' },
  { fg: 'line-strong', bg: 'canvas', min: 3, use: 'Input / select border on the page' },
]

// WCAG 2.x relative luminance and contrast ratio
export function luminance(hex: string): number {
  const h = hex.replace('#', '')
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = parseInt(h.slice(i, i + 2), 16) / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}
