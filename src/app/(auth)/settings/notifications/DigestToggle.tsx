'use client'

import { useState } from 'react'
import { setEmailDigests } from '@/app/actions/profile'

export default function DigestToggle({ initialEnabled }: { initialEnabled: boolean }) {
  const [enabled, setEnabled] = useState(initialEnabled)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleToggle() {
    const next = !enabled
    setEnabled(next)
    setPending(true)
    setError(null)

    const result = await setEmailDigests(next)

    setPending(false)
    if (result.error) {
      setEnabled(!next) // revert
      setError(result.error)
    }
  }

  return (
    <div className="flex shrink-0 flex-col items-end gap-1">
      {/* 44px tap target around a 44×24 switch (PLAN B2). One fixed name; the state is aria-pressed. */}
      <button
        type="button"
        onClick={handleToggle}
        disabled={pending}
        aria-pressed={enabled}
        aria-label="Daily digest"
        className={['flex h-11 w-11 items-center', pending ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'].join(' ')}
      >
        <span
          aria-hidden="true"
          className={[
            'relative h-6 w-11 rounded-full border-2 transition-colors duration-200',
            enabled ? 'border-accent bg-accent' : 'border-line-strong bg-pill',
          ].join(' ')}
        >
          <span
            className={[
              'absolute top-0.5 h-4 w-4 rounded-full bg-surface shadow transition-transform duration-200',
              enabled ? 'left-[18px]' : 'left-0.5',
            ].join(' ')}
          />
        </span>
      </button>
      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  )
}
