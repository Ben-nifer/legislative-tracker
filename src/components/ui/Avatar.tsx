'use client'

import { useState } from 'react'
import { cx } from './cx'

const SIZES = {
  xs: 'h-6 w-6 text-[10px]',
  sm: 'h-8 w-8 text-caption',
  md: 'h-10 w-10 text-small',
  lg: 'h-14 w-14 text-body',
  xl: 'h-20 w-20 text-title',
} as const
export type AvatarSize = keyof typeof SIZES

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((n) => n[0])
    .join('')
    .slice(0, 2)
    .toUpperCase()
}

// Photo, falling back to initials when there is none or it fails to load.
// Decorative by default (the name is printed next to it); pass `label` when
// the avatar stands alone. Decorative initials are CSS-generated content.
export function Avatar({
  src,
  name,
  size = 'md',
  label,
  className,
}: {
  src?: string | null
  name: string
  size?: AvatarSize
  label?: string
  className?: string
}) {
  const [failed, setFailed] = useState(false)
  const showPhoto = !!src && !failed
  return (
    <span
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cx(
        'inline-flex flex-none items-center justify-center overflow-hidden rounded-full bg-pill font-display font-bold text-ink',
        SIZES[size],
        className
      )}
    >
      {showPhoto ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" className="h-full w-full object-cover" onError={() => setFailed(true)} />
      ) : label ? (
        initials(name) || '?'
      ) : (
        // Decorative: drawn by CSS, not a text node, so a control wrapping the avatar
        // (e.g. the account menu) keeps its visible label = accessible name (WCAG 2.5.3)
        <span data-initials={initials(name) || '?'} className="before:content-[attr(data-initials)]" />
      )}
    </span>
  )
}
