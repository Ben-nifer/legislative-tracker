'use client'

import { useState } from 'react'
import { Plus, Check } from 'lucide-react'
import { followTopic, unfollowTopic } from '@/app/actions/social'

export default function FollowTopicButton({
  topicId,
  topicName,
  initialFollowing,
  isLoggedIn,
}: {
  topicId: string
  topicName: string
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
      ? await followTopic(topicId)
      : await unfollowTopic(topicId)

    setPending(false)
    if (result.error) setFollowing(!next)
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={!isLoggedIn || pending}
      aria-pressed={following}
      title={isLoggedIn ? (following ? `Unfollow ${topicName}` : `Follow ${topicName}`) : 'Sign in to follow topics'}
      className={[
        'inline-flex min-h-11 items-center gap-1.5 rounded-full border-[1.5px] px-3.5 text-small font-semibold transition-colors disabled:cursor-not-allowed md:min-h-9',
        following ? 'border-accent bg-accent-soft text-accent' : 'border-line bg-surface text-ink hover:border-accent hover:text-accent',
        !isLoggedIn ? 'opacity-80' : '',
      ].join(' ')}
    >
      {following ? <Check size={14} aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}
      {topicName}
    </button>
  )
}
