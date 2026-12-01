'use client'

import { useState } from 'react'
import { CheckCheck } from 'lucide-react'
import { markAllRead } from '@/app/actions/notifications'
import { buttonClasses } from '@/components/ui/Button'

export default function MarkAllReadButton({ hasUnread }: { hasUnread: boolean }) {
  const [pending, setPending] = useState(false)

  if (!hasUnread) return null

  async function handleClick() {
    if (pending) return
    setPending(true)
    await markAllRead()
    setPending(false)
  }

  return (
    <button type="button" onClick={handleClick} disabled={pending} className={buttonClasses({ variant: 'secondary', size: 'sm' })}>
      <CheckCheck size={16} aria-hidden="true" />
      Mark all as read
    </button>
  )
}
