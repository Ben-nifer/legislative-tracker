'use client'

import { usePathname } from 'next/navigation'

// Every page gets the same header, bottom tabs and footer (decision M1). The
// one exception is /welcome: onboarding is full-screen with its own minimal bar
// (build plan §5).
export function isFullScreen(pathname: string): boolean {
  return pathname === '/welcome' || pathname.startsWith('/welcome/')
}

export default function SiteChrome({ children }: { children: React.ReactNode }) {
  return isFullScreen(usePathname()) ? null : <>{children}</>
}
