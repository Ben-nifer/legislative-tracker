'use client'

import { useRouter, useSearchParams, usePathname } from 'next/navigation'
import { useCallback, useTransition } from 'react'
import { Search, X } from 'lucide-react'
import { controlClasses } from '@/components/ui/Field'
import { buttonClasses } from '@/components/ui/Button'
import { cx } from '@/components/ui/cx'

type Committee = { id: string; name: string }
type Topic = { id: string; name: string; slug: string }
type Status = string

export default function LegislationFilters({
  statuses,
  committees,
  topics = [],
}: {
  statuses: Status[]
  committees: Committee[]
  topics?: Topic[]
}) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const [isPending, startTransition] = useTransition()

  const q = searchParams.get('q') ?? ''
  const status = searchParams.get('status') ?? ''
  const committeeId = searchParams.get('committee_id') ?? ''
  const sort = searchParams.get('sort') ?? 'most_engaged'
  const topic = searchParams.get('topic') ?? ''

  const updateParam = useCallback(
    (key: string, value: string) => {
      const params = new URLSearchParams(searchParams.toString())
      if (value) {
        params.set(key, value)
      } else {
        params.delete(key)
      }
      params.delete('page')
      startTransition(() => {
        router.push(`${pathname}?${params.toString()}`, { scroll: false })
      })
    },
    [router, pathname, searchParams]
  )

  const clearAll = () => {
    startTransition(() => {
      router.push(pathname, { scroll: false })
    })
  }

  const hasFilters = q || status || committeeId || sort !== 'most_engaged' || topic
  const select = cx(controlClasses, 'w-full cursor-pointer sm:w-auto sm:max-w-[240px]')

  return (
    <div role="search" aria-busy={isPending} className={cx('flex flex-col gap-3 transition-opacity', isPending && 'opacity-60')}>
      <div className="relative w-full max-w-xl">
        <label htmlFor="legislation-q" className="sr-only">
          Search legislation
        </label>
        <Search size={18} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-muted" />
        <input
          id="legislation-q"
          type="search"
          placeholder="Keyword, bill number, topic or council member"
          defaultValue={q}
          onChange={(e) => updateParam('q', e.target.value)}
          className={cx(controlClasses, 'pl-10')}
        />
      </div>

      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        <label className="sr-only" htmlFor="legislation-sort">Sort</label>
        <select
          id="legislation-sort"
          value={sort}
          onChange={(e) => updateParam('sort', e.target.value === 'most_engaged' ? '' : e.target.value)}
          className={select}
        >
          <option value="most_engaged">Most engaged</option>
          <option value="most_recent">Most recent</option>
        </select>

        <label className="sr-only" htmlFor="legislation-status">Status</label>
        <select id="legislation-status" value={status} onChange={(e) => updateParam('status', e.target.value)} className={select}>
          <option value="">All statuses</option>
          {statuses.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>

        {topics.length > 0 && (
          <>
            <label className="sr-only" htmlFor="legislation-topic">Topic</label>
            <select id="legislation-topic" value={topic} onChange={(e) => updateParam('topic', e.target.value)} className={select}>
              <option value="">All topics</option>
              {topics.map((t) => (
                <option key={t.id} value={t.slug}>
                  {t.name}
                </option>
              ))}
            </select>
          </>
        )}

        {committees.length > 0 && (
          <>
            <label className="sr-only" htmlFor="legislation-committee">Committee</label>
            <select id="legislation-committee" value={committeeId} onChange={(e) => updateParam('committee_id', e.target.value)} className={select}>
              <option value="">All committees</option>
              {committees.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </>
        )}

        {hasFilters && (
          <button type="button" onClick={clearAll} className={buttonClasses({ variant: 'ghost', size: 'sm' })}>
            <X size={16} aria-hidden="true" />
            Clear
          </button>
        )}
      </div>
    </div>
  )
}
