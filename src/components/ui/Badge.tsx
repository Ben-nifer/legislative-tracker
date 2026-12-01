import type { ComponentProps, ReactNode } from 'react'
import { Check, Eye, Minus, ThumbsDown, ThumbsUp } from 'lucide-react'
import { STANCE_BADGE_LABEL, STANCE_TONE, statusTone, type Stance, type Tone } from '@/lib/display/tone'
import { cx } from './cx'

// Tinted pills: ink-on-soft for every tone (all ≥ 4.5:1, tokens.test.ts)
export const TONE_PILL: Record<Tone, string> = {
  neutral: 'bg-pill text-muted',
  accent: 'bg-accent-soft text-accent',
  success: 'bg-success-soft text-success',
  danger: 'bg-danger-soft text-danger',
  warning: 'bg-warning-soft text-warning',
  info: 'bg-info-soft text-info',
  badge: 'bg-badge-bg text-badge-ink',
}
export const TONE_TEXT: Record<Tone, string> = {
  neutral: 'text-muted',
  accent: 'text-accent',
  success: 'text-success',
  danger: 'text-danger',
  warning: 'text-warning',
  info: 'text-info',
  badge: 'text-badge-ink',
}
export const TONE_LINE: Record<Tone, string> = {
  neutral: 'border-line',
  accent: 'border-accent',
  success: 'border-success-line',
  danger: 'border-danger-line',
  warning: 'border-warning-line',
  info: 'border-info-line',
  badge: 'border-badge-bg',
}

// Non-interactive label: "Coming soon", counts, types
export function Badge({ tone = 'neutral', className, children, ...rest }: ComponentProps<'span'> & { tone?: Tone }) {
  return (
    <span
      className={cx('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-caption font-semibold whitespace-nowrap', TONE_PILL[tone], className)}
      {...rest}
    >
      {children}
    </span>
  )
}

// Legislation status → tone ("Committee" amber, "Hearing Scheduled" blue …)
export function StatusPill({ status, className }: { status: string; className?: string }) {
  return (
    <Badge tone={statusTone(status)} className={className}>
      {status}
    </Badge>
  )
}

const STANCE_ICON: Record<Stance, ReactNode> = {
  support: <ThumbsUp size={12} aria-hidden="true" />,
  oppose: <ThumbsDown size={12} aria-hidden="true" />,
  neutral: <Minus size={12} aria-hidden="true" />,
  watching: <Eye size={12} aria-hidden="true" />,
}

// A person's stance: icon + text (never color alone)
export function StanceBadge({ stance, className }: { stance: Stance; className?: string }) {
  return (
    <Badge tone={STANCE_TONE[stance]} className={className}>
      {STANCE_ICON[stance]}
      {STANCE_BADGE_LABEL[stance]}
    </Badge>
  )
}

// Selectable chip (filters, interests). A real toggle button with aria-pressed.
export function Chip({
  selected = false,
  className,
  children,
  type = 'button',
  ...rest
}: ComponentProps<'button'> & { selected?: boolean }) {
  return (
    <button
      type={type}
      aria-pressed={selected}
      className={cx(
        'inline-flex min-h-11 items-center gap-1.5 rounded-full border-[1.5px] px-4 text-small font-semibold transition-colors md:min-h-9',
        selected ? 'border-accent bg-accent-soft text-accent' : 'border-line bg-surface text-ink hover:border-line-strong',
        className
      )}
      {...rest}
    >
      {selected && <Check size={14} aria-hidden="true" />}
      {children}
    </button>
  )
}
