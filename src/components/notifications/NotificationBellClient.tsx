'use client'

import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import Link from 'next/link'
import { Bell } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'

export default function NotificationBellClient({
  initialCount,
  userId,
}: {
  initialCount: number
  userId: string
}) {
  const [count, setCount] = useState(initialCount)
  const pathname = usePathname()

  useEffect(() => {
    if (pathname === '/notifications') {
      setCount(0)
    }
  }, [pathname])

  useEffect(() => {
    const supabase = createClient()
    const channel = supabase
      .channel('notification-bell')
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          if (!payload.new.read) {
            setCount((c) => c + 1)
          }
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [userId])

  const label = count > 9 ? '9+' : count > 0 ? String(count) : null

  return (
    <Link
      href="/notifications"
      className="relative flex h-11 w-11 items-center justify-center rounded-full text-muted transition-colors hover:bg-sunken hover:text-ink"
      aria-label={count > 0 ? `${count} unread notifications` : 'Notifications'}
    >
      <Bell size={20} aria-hidden="true" />
      {label && (
        <span aria-hidden="true" className="absolute right-1 top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-surface bg-danger px-1 text-[10px] font-bold leading-none text-on-accent">
          {label}
        </span>
      )}
    </Link>
  )
}
