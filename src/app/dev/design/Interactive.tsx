'use client'

import { useState } from 'react'
import { Chip, SegmentedControl } from '@/components/ui'

export function ChipDemo() {
  const [on, setOn] = useState<string[]>(['Housing'])
  return (
    <div className="flex flex-wrap gap-2">
      {['Housing', 'Transit', 'Public safety', 'Parks', 'Education'].map((t) => (
        <Chip key={t} selected={on.includes(t)} onClick={() => setOn((s) => (s.includes(t) ? s.filter((x) => x !== t) : [...s, t]))}>
          {t}
        </Chip>
      ))}
    </div>
  )
}

export function SegmentedDemo() {
  const [v, setV] = useState<'latest' | 'engaged' | 'following'>('latest')
  return (
    <SegmentedControl
      label="Sort comments"
      value={v}
      onChange={setV}
      options={[
        { value: 'latest', label: 'Latest' },
        { value: 'engaged', label: 'Most engaged' },
        { value: 'following', label: 'People you follow' },
      ]}
    />
  )
}
