'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronDown, LogOut, MessageSquare, Settings, User, Users } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Avatar } from '@/components/ui/Avatar'

// Account menu: disclosure button + list of links. Closes on outside click,
// Escape (focus returns to the button) and navigation.
export default function UserMenu({ displayName, username, avatarUrl }: { displayName: string; username: string; avatarUrl: string | null }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const router = useRouter()
  const supabase = createClient()

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && open) {
        setOpen(false)
        buttonRef.current?.focus()
      }
    }
    document.addEventListener('mousedown', handleClick)
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('mousedown', handleClick)
      document.removeEventListener('keydown', handleKey)
    }
  }, [open])

  async function handleSignOut() {
    await supabase.auth.signOut()
    router.push('/')
    router.refresh()
  }

  const item = 'flex min-h-11 w-full items-center gap-2.5 px-4 text-body text-ink no-underline hover:bg-sunken'
  const links = [
    { href: `/users/${username}`, label: 'Your profile', icon: User },
    { href: '/following', label: 'Following', icon: Users },
    { href: '/followers', label: 'Followers', icon: Users },
    { href: '/settings/notifications', label: 'Notification settings', icon: Settings },
    { href: '/feedback', label: 'Feedback', icon: MessageSquare },
  ]

  return (
    <div ref={ref} className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls="user-menu"
        aria-label={`Account menu for ${displayName}`}
        className="flex min-h-11 items-center gap-1.5 rounded-full py-1 pr-2 pl-1 transition-colors hover:bg-sunken"
      >
        <Avatar src={avatarUrl} name={displayName} size="sm" />
        <ChevronDown size={16} className="text-muted" aria-hidden="true" />
      </button>

      {open && (
        <div id="user-menu" className="absolute right-0 top-full z-50 mt-2 w-64 overflow-hidden rounded-card border border-line bg-surface py-1 shadow-raised">
          <div className="border-b border-divider px-4 py-3">
            <p className="m-0 truncate font-semibold text-ink">{displayName}</p>
            <p className="m-0 truncate text-small text-muted">@{username}</p>
          </div>
          <ul className="m-0 list-none p-0 py-1">
            {links.map(({ href, label, icon: Icon }) => (
              <li key={href}>
                <Link href={href} onClick={() => setOpen(false)} className={item}>
                  <Icon size={16} className="text-muted" aria-hidden="true" />
                  {label}
                </Link>
              </li>
            ))}
          </ul>
          <div className="border-t border-divider py-1">
            <button type="button" onClick={handleSignOut} className={item}>
              <LogOut size={16} className="text-muted" aria-hidden="true" />
              Sign out
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
