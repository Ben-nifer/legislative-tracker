import type { ComponentProps, ElementType } from 'react'
import { cx } from './cx'

// Surfaces. `card` = white with a hairline border (sections, page cards);
// `sunken` = inset panels; `dashed` = "coming soon" / placeholder panels.
export type CardVariant = 'card' | 'sunken' | 'dashed' | 'accent'

const VARIANTS: Record<CardVariant, string> = {
  card: 'border border-line bg-surface',
  sunken: 'bg-sunken',
  dashed: 'border border-dashed border-dash bg-sunken',
  accent: 'border border-accent bg-accent-soft',
}

export function cardClasses({ variant = 'card', padded = true, className }: { variant?: CardVariant; padded?: boolean; className?: string } = {}) {
  return cx('rounded-card', VARIANTS[variant], padded && 'p-4 sm:p-5', className)
}

type CardProps<T extends ElementType> = { as?: T; variant?: CardVariant; padded?: boolean } & Omit<ComponentProps<T>, 'as'>

export function Card<T extends ElementType = 'div'>({ as, variant, padded, className, ...rest }: CardProps<T>) {
  const Tag = (as ?? 'div') as ElementType
  return <Tag className={cardClasses({ variant, padded, className })} {...rest} />
}

// A list inside a card: full-width rows separated by dividers (home sections, See all)
export function CardList({ className, ...rest }: ComponentProps<'div'>) {
  return <div className={cx('flex flex-col overflow-hidden rounded-card border border-line bg-surface [&>*]:border-b [&>*]:border-divider [&>*:last-child]:border-b-0', className)} {...rest} />
}
