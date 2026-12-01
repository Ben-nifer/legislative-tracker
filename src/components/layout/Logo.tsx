// Logo tile + name (design export). The name shortens on phones so the header
// stays on one row at 320 px with the bell and avatar.
export default function Logo() {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <span className="flex h-8 w-8 flex-none items-center justify-center rounded-[9px] bg-accent" aria-hidden="true">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 21h18" />
          <path d="M5 21V10" />
          <path d="M19 21V10" />
          <path d="M9 21V10" />
          <path d="M15 21V10" />
          <path d="M2 10 12 3l10 7" />
        </svg>
      </span>
      <span className="truncate font-display text-heading font-bold text-ink">
        <span className="lg:hidden">NYC Tracker</span>
        <span className="hidden lg:inline">NYC Legislative Tracker</span>
      </span>
    </span>
  )
}
