'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { formatDistanceToNow } from 'date-fns'
import { Flag, MessageSquare, Pencil, Trash2 } from 'lucide-react'
import Link from 'next/link'
import VoteButtons from './VoteButtons'
import { reportComment, editComment, deleteComment } from '@/app/actions/comments'
import { Avatar } from '@/components/ui/Avatar'
import { StanceBadge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { controlClasses } from '@/components/ui/Field'
import { cx } from '@/components/ui/cx'

export type CommentData = {
  id: string
  body: string
  created_at: string
  updated_at: string
  stance_context: 'support' | 'oppose' | 'neutral' | null
  vote_score: number
  user_vote: 1 | -1 | null
  isOwn: boolean
  author: {
    username: string
    display_name: string
  }
  replies: CommentData[]
}

const ACTION = 'inline-flex min-h-11 items-center gap-1.5 rounded-full px-2 text-small font-semibold transition-colors md:min-h-8'
const FIELD = cx(controlClasses, 'resize-none overflow-hidden py-2 leading-relaxed')

export default function CommentItem({
  comment,
  legislationId,
  isLoggedIn,
  onReply,
  depth = 0,
}: {
  comment: CommentData
  legislationId: string
  isLoggedIn: boolean
  onReply: (parentId: string, body: string) => Promise<string | undefined>
  depth?: number
}) {
  const router = useRouter()
  const [showReply, setShowReply] = useState(false)
  const [showReplies, setShowReplies] = useState(true)
  const [replyBody, setReplyBody] = useState('')
  const [replyLoading, setReplyLoading] = useState(false)
  const [replyError, setReplyError] = useState<string | null>(null)
  const [reported, setReported] = useState(false)
  const [collapsed, setCollapsed] = useState(false)

  const [localBody, setLocalBody] = useState(comment.body)
  const [isEdited, setIsEdited] = useState(comment.updated_at !== comment.created_at)
  const [showEdit, setShowEdit] = useState(false)
  const [editBody, setEditBody] = useState(comment.body)
  const [editLoading, setEditLoading] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)
  const [deleted, setDeleted] = useState(false)
  const [deleteLoading, setDeleteLoading] = useState(false)

  async function handleReport() {
    if (reported) return
    await reportComment(comment.id)
    setReported(true)
  }

  async function handleEditSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!editBody.trim() || editLoading) return
    setEditLoading(true)
    setEditError(null)
    const result = await editComment(comment.id, editBody.trim())
    setEditLoading(false)
    if (result.error) {
      setEditError(result.error)
    } else {
      setLocalBody(editBody.trim())
      setIsEdited(true)
      setShowEdit(false)
      router.refresh()
    }
  }

  async function handleDelete() {
    if (deleteLoading) return
    setDeleteLoading(true)
    const result = await deleteComment(comment.id)
    if (result.error) {
      setDeleteLoading(false)
    } else {
      setDeleted(true)
      router.refresh()
    }
  }

  async function handleReplySubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!replyBody.trim() || replyLoading) return
    setReplyLoading(true)
    setReplyError(null)
    const err = await onReply(comment.id, replyBody.trim())
    setReplyLoading(false)
    if (err) {
      setReplyError(err)
    } else {
      setReplyBody('')
      setShowReply(false)
      setShowReplies(true)
    }
  }

  if (deleted) return null

  const isTopLevel = depth === 0
  const replyCount = comment.replies.length

  return (
    <article id={`comment-${comment.id}`} aria-label={`Comment by ${comment.author.display_name}`} className={isTopLevel ? 'rounded-card border border-line bg-surface' : ''}>
      <div className="flex gap-3 p-3 sm:p-4">
        <div className="flex flex-none flex-col items-center gap-1">
          <Avatar name={comment.author.display_name} size="sm" />
          {isTopLevel && (
            <button
              type="button"
              onClick={() => setCollapsed((v) => !v)}
              aria-expanded={!collapsed}
              aria-label={collapsed ? 'Expand comment' : 'Collapse comment'}
              className="group/line flex min-h-6 w-6 flex-1 justify-center"
            >
              <span aria-hidden="true" className="w-0.5 flex-1 rounded-full bg-divider transition-colors group-hover/line:bg-accent" />
            </button>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
            <Link href={`/users/${comment.author.username}`} className="text-body font-semibold text-ink no-underline hover:text-accent">
              {comment.author.display_name}
            </Link>
            <span className="text-caption text-muted">@{comment.author.username}</span>
            {comment.stance_context && <StanceBadge stance={comment.stance_context} />}
            <time dateTime={comment.created_at} className="ml-auto text-caption text-muted" title={new Date(comment.created_at).toLocaleString()}>
              {formatDistanceToNow(new Date(comment.created_at), { addSuffix: true })}
            </time>
          </div>

          {collapsed ? (
            <button type="button" onClick={() => setCollapsed(false)} className="min-h-11 text-small text-muted italic hover:text-ink md:min-h-8">
              Comment collapsed. Show it
            </button>
          ) : (
            <>
              {showEdit ? (
                <form onSubmit={handleEditSubmit} className="flex flex-col gap-2">
                  <label htmlFor={`edit-${comment.id}`} className="sr-only">Edit your comment</label>
                  <textarea
                    id={`edit-${comment.id}`}
                    value={editBody}
                    onChange={(e) => {
                      setEditBody(e.target.value)
                      e.target.style.height = 'auto'
                      e.target.style.height = e.target.scrollHeight + 'px'
                    }}
                    onKeyDown={(e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') handleEditSubmit(e as unknown as React.FormEvent)
                    }}
                    rows={3}
                    maxLength={2000}
                    autoFocus
                    className={FIELD}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="m-0 text-caption text-muted">{editBody.length}/2000 · ⌘↵ to save</p>
                    <div className="flex items-center gap-2">
                      {editError && <p role="alert" className="m-0 text-small font-semibold text-danger">{editError}</p>}
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setShowEdit(false)
                          setEditBody(localBody)
                          setEditError(null)
                        }}
                      >
                        Cancel
                      </Button>
                      <Button type="submit" size="sm" disabled={editLoading || !editBody.trim()}>
                        {editLoading ? 'Saving…' : 'Save'}
                      </Button>
                    </div>
                  </div>
                </form>
              ) : (
                <p className="m-0 text-body leading-relaxed break-words whitespace-pre-wrap text-ink">
                  {localBody}
                  {isEdited && <span className="ml-1.5 text-caption text-muted">(edited)</span>}
                </p>
              )}

              {!showEdit && (
                <div className="mt-2 -ml-2 flex flex-wrap items-center gap-x-1 gap-y-0">
                  <VoteButtons commentId={comment.id} initialScore={comment.vote_score} initialUserVote={comment.user_vote} isLoggedIn={isLoggedIn} />

                  {isLoggedIn && (
                    <button
                      type="button"
                      onClick={() => setShowReply((v) => !v)}
                      aria-expanded={showReply}
                      className={cx(ACTION, showReply ? 'text-accent' : 'text-muted hover:bg-sunken hover:text-ink')}
                    >
                      <MessageSquare size={16} aria-hidden="true" />
                      {showReply ? 'Cancel reply' : 'Reply'}
                    </button>
                  )}

                  {replyCount > 0 && (
                    <button type="button" onClick={() => setShowReplies((v) => !v)} aria-expanded={showReplies} className={cx(ACTION, 'text-muted hover:bg-sunken hover:text-ink')}>
                      {showReplies ? `Hide ${replyCount} ${replyCount === 1 ? 'reply' : 'replies'}` : `Show ${replyCount} ${replyCount === 1 ? 'reply' : 'replies'}`}
                    </button>
                  )}

                  <div className="ml-auto flex items-center">
                    {comment.isOwn ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setShowEdit(true)
                            setEditBody(localBody)
                          }}
                          className={cx(ACTION, 'text-muted hover:bg-sunken hover:text-ink')}
                        >
                          <Pencil size={14} aria-hidden="true" /> Edit
                        </button>
                        <button type="button" onClick={handleDelete} disabled={deleteLoading} className={cx(ACTION, 'text-muted hover:bg-danger-soft hover:text-danger disabled:cursor-not-allowed')}>
                          <Trash2 size={14} aria-hidden="true" /> {deleteLoading ? 'Deleting…' : 'Delete'}
                        </button>
                      </>
                    ) : !reported ? (
                      <button type="button" onClick={handleReport} className={cx(ACTION, 'text-muted hover:bg-danger-soft hover:text-danger')}>
                        <Flag size={14} aria-hidden="true" /> Report
                      </button>
                    ) : (
                      <span className="px-2 text-small text-muted">Reported. Thanks</span>
                    )}
                  </div>
                </div>
              )}

              {showReply && (
                <form onSubmit={handleReplySubmit} className="mt-3 flex flex-col gap-2">
                  <label htmlFor={`reply-${comment.id}`} className="sr-only">Reply to {comment.author.display_name}</label>
                  <textarea
                    id={`reply-${comment.id}`}
                    value={replyBody}
                    onChange={(e) => {
                      setReplyBody(e.target.value)
                      e.target.style.height = 'auto'
                      e.target.style.height = e.target.scrollHeight + 'px'
                    }}
                    onKeyDown={(e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') handleReplySubmit(e as unknown as React.FormEvent)
                    }}
                    placeholder={`Replying to @${comment.author.username}…`}
                    rows={2}
                    maxLength={2000}
                    autoFocus
                    className={FIELD}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="m-0 text-caption text-muted">{replyBody.length}/2000 · ⌘↵ to post</p>
                    <div className="flex items-center gap-2">
                      {replyError && <p role="alert" className="m-0 text-small font-semibold text-danger">{replyError}</p>}
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setShowReply(false)
                          setReplyBody('')
                        }}
                      >
                        Cancel
                      </Button>
                      <Button type="submit" size="sm" disabled={replyLoading || !replyBody.trim()}>
                        {replyLoading ? 'Posting…' : 'Reply'}
                      </Button>
                    </div>
                  </div>
                </form>
              )}
            </>
          )}
        </div>
      </div>

      {!collapsed && showReplies && replyCount > 0 && (
        <ul className="m-0 list-none divide-y divide-divider border-t border-divider p-0 pl-6 sm:pl-10">
          {comment.replies.map((reply) => (
            <li key={reply.id}>
              <CommentItem comment={reply} legislationId={legislationId} isLoggedIn={isLoggedIn} onReply={onReply} depth={depth + 1} />
            </li>
          ))}
        </ul>
      )}
    </article>
  )
}
