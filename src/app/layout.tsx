import type { Metadata, Viewport } from 'next'
import './globals.css'
import Header from '@/components/layout/Header'
import Footer from '@/components/layout/Footer'
import SiteChrome from '@/components/layout/SiteChrome'
import { civicFontClasses } from '@/components/onboarding/fonts'

export const metadata: Metadata = {
  title: 'NYC Legislative Tracker',
  description: 'Track, understand, and engage with New York City Council legislation.',
}

export const viewport: Viewport = {
  themeColor: '#FFFFFF',
}

// The civic shell on every page (docs/design-system.md): Inter + Space
// Grotesk, header, bottom tabs on phones, footer.
export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en" className={civicFontClasses}>
      <body className="flex min-h-dvh flex-col bg-canvas font-sans text-ink antialiased">
        <SiteChrome>
          <Header />
        </SiteChrome>
        <div id="content" tabIndex={-1} className="flex flex-1 flex-col outline-none">
          {children}
        </div>
        <SiteChrome>
          <Footer />
        </SiteChrome>
      </body>
    </html>
  )
}
