// Map legislation statuses and stances to semantic color tones
// (docs/design-system.md "Semantic colors"). Pure; used by StatusPill,
// StanceBadge and the stance controls.

export type Tone = 'neutral' | 'accent' | 'success' | 'danger' | 'warning' | 'info' | 'badge'

// Legistar status strings ("Committee", "Hearing Scheduled", "Enacted",
// "Adopted", "Vetoed", "Filed (End of Session)", "Laid Over in Committee" …)
export function statusTone(status: string | null | undefined): Tone {
  const s = (status ?? '').toLowerCase()
  if (!s) return 'neutral'
  if (s.includes('veto') || s.includes('fail') || s.includes('withdrawn')) return 'danger'
  if (s.includes('enact') || s.includes('adopt') || s.includes('approved') || s.includes('passed')) return 'success'
  if (s.includes('hearing')) return 'info'
  if (s.includes('committee')) return 'warning'
  return 'neutral'
}

export type Stance = 'support' | 'oppose' | 'neutral' | 'watching'

export const STANCE_TONE: Record<Stance, Tone> = {
  support: 'success',
  oppose: 'danger',
  neutral: 'warning',
  watching: 'info',
}

// Button labels (imperative) and badge labels (describing a person's stance)
export const STANCE_LABEL: Record<Stance, string> = {
  support: 'Support',
  oppose: 'Oppose',
  neutral: 'Neutral',
  watching: 'Watching',
}
export const STANCE_BADGE_LABEL: Record<Stance, string> = {
  support: 'Supports',
  oppose: 'Opposes',
  neutral: 'Neutral',
  watching: 'Watching',
}

export function isStance(v: unknown): v is Stance {
  return v === 'support' || v === 'oppose' || v === 'neutral' || v === 'watching'
}
