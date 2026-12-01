'use client'

import { useState } from 'react'
import { Pencil } from 'lucide-react'
import { updateProfile } from '@/app/actions/profile'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Textarea } from '@/components/ui/Field'

export default function AboutEditor({
  initialBio,
  displayName,
  isOwnProfile,
}: {
  initialBio: string | null
  displayName: string
  isOwnProfile: boolean
}) {
  const [bio, setBio] = useState(initialBio ?? '')
  const [isEditing, setIsEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSave() {
    setSaving(true)
    setError(null)
    const result = await updateProfile({ display_name: displayName, bio: bio.trim() || null })
    setSaving(false)
    if (result.error) {
      setError(result.error)
    } else {
      setIsEditing(false)
    }
  }

  function handleCancel() {
    setBio(initialBio ?? '')
    setError(null)
    setIsEditing(false)
  }

  return (
    <Card as="section" aria-labelledby="about-heading">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 id="about-heading" className="m-0 font-display text-heading font-bold text-ink">About</h2>
        {isOwnProfile && !isEditing && (
          <Button variant="ghost" size="sm" onClick={() => setIsEditing(true)}>
            <Pencil size={14} aria-hidden="true" /> Edit
          </Button>
        )}
      </div>

      {isEditing ? (
        <div className="flex flex-col gap-3">
          <label htmlFor="about-bio" className="sr-only">About you</label>
          <Textarea
            id="about-bio"
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            placeholder="Tell others a bit about yourself…"
            rows={3}
            maxLength={200}
            autoFocus
            className="resize-none"
          />
          {error && <p role="alert" className="m-0 text-small font-semibold text-danger">{error}</p>}
          <div className="flex items-center gap-2">
            <Button size="sm" onClick={handleSave} disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </Button>
            <Button variant="ghost" size="sm" onClick={handleCancel}>
              Cancel
            </Button>
            <span className="ml-auto text-caption text-muted">{bio.length}/200</span>
          </div>
        </div>
      ) : bio ? (
        <p className="m-0 text-body leading-relaxed text-ink">{bio}</p>
      ) : (
        <p className="m-0 text-body text-muted">{isOwnProfile ? 'Add a few words about yourself.' : 'No bio yet.'}</p>
      )}
    </Card>
  )
}
