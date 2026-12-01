'use client'

import { useState } from 'react'
import { ArrowUp, ArrowDown } from 'lucide-react'
import { voteComment } from '@/app/actions/comments'

export default function VoteButtons({
  commentId,
  initialScore,
  initialUserVote,
  isLoggedIn,
}: {
  commentId: string
  initialScore: number
  initialUserVote: 1 | -1 | null
  isLoggedIn: boolean
}) {
  const [score, setScore] = useState(initialScore)
  const [userVote, setUserVote] = useState<1 | -1 | null>(initialUserVote)
  const [pending, setPending] = useState(false)

  async function handleVote(v: 1 | -1) {
    if (!isLoggedIn || pending) return
    const prev = userVote
    const prevScore = score
    const next: 1 | -1 | 0 = prev === v ? 0 : v
    setUserVote(next === 0 ? null : next)
    setScore(prevScore + (next === 0 ? -prev! : next - (prev ?? 0)))
    setPending(true)
    const result = await voteComment(commentId, next)
    setPending(false)
    if (result.error) {
      setUserVote(prev)
      setScore(prevScore)
    }
  }

  const scoreColor = score > 0 ? 'text-accent' : score < 0 ? 'text-danger' : 'text-muted'
  const base = 'inline-flex h-11 w-11 items-center justify-center rounded-full transition-colors md:h-8 md:w-8'

  return (
    <div className="flex items-center" role="group" aria-label="Vote on this comment">
      <button
        type="button"
        onClick={() => handleVote(1)}
        disabled={!isLoggedIn || pending}
        aria-pressed={userVote === 1}
        aria-label="Upvote"
        title={isLoggedIn ? 'Upvote' : 'Sign in to vote'}
        className={[base, !isLoggedIn ? 'cursor-not-allowed text-muted opacity-50' : userVote === 1 ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-sunken hover:text-accent'].join(' ')}
      >
        <ArrowUp size={16} aria-hidden="true" />
      </button>
      <span className={`min-w-[1.5rem] text-center text-small font-semibold tabular-nums ${scoreColor}`} aria-label={`Score ${score}`}>
        {score}
      </span>
      <button
        type="button"
        onClick={() => handleVote(-1)}
        disabled={!isLoggedIn || pending}
        aria-pressed={userVote === -1}
        aria-label="Downvote"
        title={isLoggedIn ? 'Downvote' : 'Sign in to vote'}
        className={[base, !isLoggedIn ? 'cursor-not-allowed text-muted opacity-50' : userVote === -1 ? 'bg-danger-soft text-danger' : 'text-muted hover:bg-sunken hover:text-danger'].join(' ')}
      >
        <ArrowDown size={16} aria-hidden="true" />
      </button>
    </div>
  )
}
