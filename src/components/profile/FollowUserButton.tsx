'use client'

import { useState } from 'react'
import { UserPlus, UserCheck } from 'lucide-react'
import { followUser, unfollowUser } from '@/app/actions/social'
import { buttonClasses } from '@/components/ui/Button'

export default function FollowUserButton({
  targetUserId,
  initialIsFollowing,
  isOwnProfile,
}: {
  targetUserId: string
  initialIsFollowing: boolean
  isOwnProfile: boolean
}) {
  const [following, setFollowing] = useState(initialIsFollowing)
  const [pending, setPending] = useState(false)

  if (isOwnProfile) return null

  async function handleClick() {
    if (pending) return
    const next = !following
    setFollowing(next)
    setPending(true)
    const result = next
      ? await followUser(targetUserId)
      : await unfollowUser(targetUserId)
    setPending(false)
    if (result.error) setFollowing(!next)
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
