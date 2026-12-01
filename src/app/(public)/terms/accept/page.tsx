import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { Scale } from 'lucide-react'

export const metadata = {
  title: 'Terms of Service — NYC Legislative Tracker',
}

export default async function TermsAcceptPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>
}) {
  const { next } = await searchParams
  const destination = next && next.startsWith('/') ? next : '/'

  async function accept(formData: FormData) {
    'use server'
    const checked = formData.get('accepted')
    if (checked !== 'true') return

    const cookieStore = await cookies()
    cookieStore.set('terms_accepted', '1', {
      path: '/',
      maxAge: 60 * 60 * 24 * 365,
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
    })
    redirect(destination)
  }

  return (
    <div className="flex-1 flex items-center justify-center px-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <div className="flex items-center justify-center gap-2 mb-3">
            <Scale size={20} className="text-accent" />
            <span className="text-lg font-semibold text-ink">NYC Legislative Tracker</span>
          </div>
          <h1 className="text-2xl font-bold text-ink">Terms of Service</h1>
          <p className="text-muted mt-1 text-sm">Please review and accept our terms to continue</p>
        </div>

        <div className="bg-surface rounded border border-line p-6 space-y-5">
          <div className="rounded border border-line bg-sunken p-4 max-h-64 overflow-y-auto text-sm text-ink space-y-3">
            <p>
              <span className="font-medium text-ink">NYC Legislative Tracker</span> is a civic
              engagement platform. By continuing you agree to:
            </p>
            <ul className="space-y-2 list-disc list-inside text-muted">
              <li>Post only civil and lawful content</li>
              <li>Not misuse the platform or another user&apos;s account</li>
              <li>Understand that legislative data is for informational purposes only</li>
              <li>Allow us to store your email and profile information to operate the service</li>
            </ul>
            <p>
              Legislative data is sourced from the NYC Council Legistar API (public record). We do
              not sell your personal data.
            </p>
            <p>
              <Link href="/terms" target="_blank" className="text-accent hover:text-accent-hover transition-colors underline">
                Read the full Terms of Service &rarr;
              </Link>
            </p>
          </div>

          <form action={accept} className="space-y-4">
            <label className="flex items-start gap-3 cursor-pointer group">
              <input
                type="checkbox"
                name="accepted"
                value="true"
                required
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-line-strong bg-surface text-accent focus:ring-accent"
              />
              <span className="text-sm text-ink group-hover:text-ink transition-colors">
                I have read and agree to the Terms of Service
              </span>
            </label>

            <button
              type="submit"
              className="w-full px-4 py-2.5 rounded bg-accent hover:bg-accent-hover text-on-accent text-sm font-bold uppercase tracking-wide transition-colors"
            >
              Continue
            </button>
          </form>
        </div>
      </div>
    </div>
  )
}
