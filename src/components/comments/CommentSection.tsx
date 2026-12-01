'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { MessageSquare } from 'lucide-react'
import { Button, ButtonLink } from '@/components/ui/Button'
import { SegmentedControl } from '@/components/ui/Tabs'
import { controlClasses } from '@/components/ui/Field'
import { cx } from '@/components/ui/cx'
import { addComment } from '@/app/actions/comments'
import CommentItem, { type CommentData } from './CommentItem'

type Sort = 'latest' | 'most_liked'

export default function CommentSection({
  legislationId,
  initialComments,
  isLoggedIn,
}: {
  legislationId: string
  initialComments: CommentData[]
  isLoggedIn: boolean
}) {
  const router = useRouter()
  const [comments, setComments] = useState<CommentData[]>(initialComments)

  const [sort, setSort] = useState<Sort>('latest')
  const [body, setBody] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const MAX = 2000

  useEffect(() => {
    const hash = window.location.hash
    if (!hash.startsWith('#comment-')) return
    const el = document.getElementById(hash.slice(1))
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [])

  function autoResize() {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = el.scrollHeight + 'px'
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!body.trim() || loading) return
    setLoading(true)
    setError(null)
    const result = await addComment(legislationId, body.trim())
    setLoading(false)
    if (result.error) {
      setError(result.error)
    } else if (result.comment) {
      setComments((prev) => [
        { ...result.comment!, vote_score: 0, user_vote: null, isOwn: true, updated_at: result.comment!.created_at, replies: [] },
        ...prev,
      ])
      setBody('')
      if (textareaRef.current) textareaRef.current.style.height = 'auto'
      router.refresh()
    }
  }

  async function handleReply(parentId: string, replyBody: string): Promise<string | undefined> {
    const result = await addComment(legislationId, replyBody, parentId)
    if (result.error) return result.error
    if (result.comment) {
      setComments((prev) =>
        prev.map((c) =>
          c.id === parentId
            ? { ...c, replies: [...c.replies, { ...result.comment!, vote_score: 0, user_vote: null, isOwn: true, updated_at: result.comment!.created_at, replies: [] }] }
            : c
        )
      )
      router.refresh()
    }
    return undefined
  }

  const sorted = useMemo(() => {
    const list = [...comments]
    if (sort === 'most_liked') {
      list.sort((a, b) => b.vote_score - a.vote_score)
    } else {
      list.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    }
    return list
  }, [comments, sort])

  const totalCount = comments.reduce((n, c) => n + 1 + c.replies.length, 0)

  return (
    <div id="comments" className="flex scroll-mt-24 flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="m-0 flex items-center gap-2 font-display text-heading font-bold text-ink">
          <MessageSquare size={18} aria-hidden="true" className="text-muted" />
          Discussion
          {totalCount > 0 && <span className="font-sans text-small font-semibold text-muted tabular-nums">{totalCount}</span>}
        </h2>
        {totalCount > 1 && (
          <SegmentedControl
            label="Sort comments"
            value={sort}
            onChange={setSort}
            options={[
              { value: 'latest', label: 'Latest' },
              { value: 'most_liked', label: 'Most liked' },
            ]}
          />
        )}
      </div>

      {isLoggedIn ? (
        <form onSubmit={handleSubmit} className="flex flex-col gap-2">
          <label htmlFor="comment-body" className="sr-only">
            Your comment
          </label>
          <textarea
            id="comment-body"
            ref={textareaRef}
            value={body}
            onChange={(e) => {
              setBody(e.target.value)
              autoResize()
            }}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') handleSubmit(e as unknown as React.FormEvent)
            }}
            placeholder="Share what you think about this bill…"
            rows={3}
            maxLength={MAX}
            className={cx(controlClasses, 'min-h-24 resize-none overflow-hidden py-2.5 leading-relaxed')}
          />
          {error && (
            <p role="alert" className="m-0 rounded-tile bg-danger-soft px-3 py-2 text-small font-semibold text-danger">
              {error}
            </p>
          )}
          <div className="flex items-center justify-between gap-3">
            <span className={`text-caption ${body.length > MAX * 0.9 ? 'font-semibold text-warning' : 'text-muted'}`}>
              {body.length > 0 ? `${body.length}/${MAX} · ⌘↵ to post` : ''}
            </span>
            <Button type="submit" size="sm" disabled={loading || !body.trim()}>
              {loading ? 'Posting…' : 'Post comment'}
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-tile bg-sunken px-4 py-3">
          <span className="text-body text-muted">Sign in to join the discussion.</span>
          <ButtonLink href="/login" variant="secondary" size="sm">
            Sign in
          </ButtonLink>
        </div>
      )}

      {sorted.length === 0 ? (
        <p className="m-0 py-6 text-center text-body text-muted">No comments yet. Be the first to share what you think.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {sorted.map((comment) => (
            <li key={comment.id}>
              <CommentItem comment={comment} legislationId={legislationId} isLoggedIn={isLoggedIn} onReply={handleReply} />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
