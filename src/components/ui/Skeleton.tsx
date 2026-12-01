import { cx } from './cx'

// Loading placeholder. Decorative: wrap a group in an element with
// aria-busy / a visually hidden "Loading…" label.
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cx('animate-pulse rounded-md bg-pill', className)} />
}

export function SkeletonCard({ lines = 3 }: { lines?: number }) {
  return (
    <div aria-hidden="true" className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4">
      <div className="flex gap-2">
        <Skeleton className="h-5 w-20 rounded-full" />
        <Skeleton className="h-5 w-16 rounded-full" />
      </div>
      <Skeleton className="h-4 w-full" />
      {Array.from({ length: lines - 1 }).map((_, i) => (
        <Skeleton key={i} className={i % 2 ? 'h-3 w-2/3' : 'h-3 w-5/6'} />
      ))}
    </div>
  )
}
