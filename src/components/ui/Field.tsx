import type { ComponentProps, ReactNode } from 'react'
import { cx } from './cx'

// Form controls. Borders use line-strong (≥ 3:1, WCAG 1.4.11); 44 px tall.
export const controlClasses =
  'min-h-11 w-full rounded-tile border border-line-strong bg-surface px-3.5 text-body text-ink placeholder:text-muted ' +
  'transition-colors hover:border-ink focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent ' +
  'disabled:cursor-not-allowed disabled:bg-sunken disabled:opacity-70'

export function Input({ className, ...rest }: ComponentProps<'input'>) {
  return <input className={cx(controlClasses, className)} {...rest} />
}

export function Select({ className, children, ...rest }: ComponentProps<'select'>) {
  return (
    <select className={cx(controlClasses, 'w-auto cursor-pointer pr-9', className)} {...rest}>
      {children}
    </select>
  )
}

export function Textarea({ className, ...rest }: ComponentProps<'textarea'>) {
  return <textarea className={cx(controlClasses, 'min-h-24 py-2.5 leading-relaxed', className)} {...rest} />
}

// Visible label above a control (placeholders are not labels)
export function Field({ label, htmlFor, hint, children, className }: { label: ReactNode; htmlFor: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cx('flex flex-col gap-1.5', className)}>
      <label htmlFor={htmlFor} className="text-small font-semibold text-ink">
        {label}
      </label>
      {children}
      {hint && <p className="m-0 text-caption text-muted">{hint}</p>}
    </div>
  )
}
