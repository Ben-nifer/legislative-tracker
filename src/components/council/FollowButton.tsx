'use client'

import { useState } from 'react'
import { UserPlus, UserCheck } from 'lucide-react'
import { followLegislator, unfollowLegislator } from '@/app/actions/social'
import { buttonClasses } from '@/components/ui/Button'

export default function FollowButton({
  legislatorId,
  initialFollowing,
  isLoggedIn,
}: {
  legislatorId: string
  initialFollowing: boolean
  isLoggedIn: boolean
}) {
  const [following, setFollowing] = useState(initialFollowing)
  const [pending, setPending] = useState(false)

  async function handleClick() {
    if (!isLoggedIn || pending) return

    const next = !following
    setFollowing(next)
    setPending(true)

    const result = next
      ? await followLegislator(legislatorId)
      : await unfollowLegislator(legislatorId)

    setPending(false)
    if (result.error) setFollowing(!next) // revert on error
  }

  if (!isLoggedIn) {
    return (
      <a href="/login" className={buttonClasses({ variant: 'secondary', size: 'sm' })}>
        <UserPlus size={16} aria-hidden="true" /> Follow
      </a>
    )
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={pending}
      aria-pressed={following}
      className={buttonClasses({ variant: following ? 'soft' : 'primary', size: 'sm' })}
    >
      {following ? (
        <>
          <UserCheck size={16} aria-hidden="true" /> Following
        </>
      ) : (
        <>
          <UserPlus size={16} aria-hidden="true" /> Follow
        </>
      )}
    </button>
  )
}
