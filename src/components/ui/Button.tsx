import Link from 'next/link'
import type { ComponentProps } from 'react'
import { cx } from './cx'

// Buttons are pills (design export). Every size keeps a 44 px target on touch
// screens; `sm` shrinks to 36 px only from the md breakpoint (mouse-sized UI).

export type ButtonVariant = 'primary' | 'secondary' | 'soft' | 'ghost' | 'danger'
export type ButtonSize = 'sm' | 'md' | 'lg'

const BASE =
  'inline-flex items-center justify-center gap-2 rounded-full font-semibold no-underline transition-colors select-none ' +
  'disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50'

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-on-accent hover:bg-accent-hover',
  secondary: 'border-[1.5px] border-accent bg-surface text-accent hover:bg-accent-soft',
  soft: 'bg-accent-soft text-accent hover:bg-accent-soft-hover',
  ghost: 'text-muted hover:bg-sunken hover:text-ink',
  danger: 'bg-danger text-on-accent hover:bg-danger-hover',
}

const SIZES: Record<ButtonSize, string> = {
  sm: 'min-h-11 px-3.5 text-small md:min-h-9',
  md: 'min-h-11 px-[18px] text-body',
  lg: 'min-h-12 px-6 text-base',
}

export function buttonClasses({
  variant = 'primary',
  size = 'md',
  block = false,
  className,
}: { variant?: ButtonVariant; size?: ButtonSize; block?: boolean; className?: string } = {}) {
  return cx(BASE, VARIANTS[variant], SIZES[size], block && 'w-full', className)
}

type Own = { variant?: ButtonVariant; size?: ButtonSize; block?: boolean }

export function Button({ variant, size, block, className, type = 'button', ...rest }: ComponentProps<'button'> & Own) {
  return <button type={type} className={buttonClasses({ variant, size, block, className })} {...rest} />
}

export function ButtonLink({ variant, size, block, className, ...rest }: ComponentProps<typeof Link> & Own) {
  return <Link className={buttonClasses({ variant, size, block, className })} {...rest} />
}

// Square icon-only button (44 px). Always pass an aria-label.
export function IconButton({ className, type = 'button', ...rest }: ComponentProps<'button'> & { 'aria-label': string }) {
  return (
    <button
      type={type}
      className={cx(
        'inline-flex h-11 w-11 flex-none items-center justify-center rounded-full text-muted transition-colors hover:bg-sunken hover:text-ink disabled:opacity-50',
        className
      )}
      {...rest}
    />
  )
}
