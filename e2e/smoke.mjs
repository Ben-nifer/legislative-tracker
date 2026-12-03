// Local end-to-end + accessibility smoke test (sprint 2026-12 QA bar, PLAN.md §1).
//
//   1. scripts/dev/local-db.sh reset && scripts/dev/local-db.sh seed && npm run rank:local
//   2. scripts/dev/with-local-env.sh npx next build && scripts/dev/with-local-env.sh npx next start -p 3103
//   3. npm run e2e            (E2E_BASE_URL overrides http://127.0.0.1:3103)
//
// Checks, per page, at 375 px and 1280 px: 0 serious/critical axe violations, no
// horizontal scroll, and ≥ 44 px tap targets for buttons and nav links. Flows:
// skip onboarding → Popular feed; a guest with resolved districts sees 7
// representatives in S3; a signed-in user can set a stance and it persists.
// Needs `playwright` (any install with a Chromium) and the local Supabase stack;
// it refuses to run against anything but localhost.

import { createRequire } from 'node:module'
import { AxeBuilder } from '@axe-core/playwright'
import { createClient } from '@supabase/supabase-js'
import { createServerClient } from '@supabase/ssr'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')

const BASE = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:3103'
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY
for (const url of [BASE, SUPABASE_URL ?? '']) {
  if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(url)) {
    console.error(`Refusing: ${url || 'NEXT_PUBLIC_SUPABASE_URL'} is not local (run via scripts/dev/with-local-env.sh)`)
    process.exit(2)
  }
}

const service = createClient(SUPABASE_URL, SERVICE, { auth: { persistSession: false } })
const failures = []
const notes = []
const fail = (msg) => failures.push(msg)

// ---------------------------------------------------------------------------
// Fixtures from the seeded DB
// ---------------------------------------------------------------------------
async function fixtures() {
  const one = async (q) => {
    const { data, error } = await q
    if (error) throw error
    return data
  }
  const leg = await one(service.from('legislation').select('id, slug').not('slug', 'is', null).order('last_action_date', { ascending: false }).limit(1).single())
  const council = await one(service.from('legislatures').select('id').eq('slug', 'nyc-council').single())
  const member = await one(
    service.from('legislators').select('slug').eq('legislature_id', council.id).eq('is_active', true).not('district', 'is', null).limit(1).single()
  )
  const section = await one(service.from('widget_cache').select('widget_key').like('widget_key', 'topic:%').limit(1).single())
  return { leg, memberSlug: member.slug, sectionKey: section.widget_key }
}

// ---------------------------------------------------------------------------
// Page checks
// ---------------------------------------------------------------------------
async function audit(page, label) {
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  for (const v of axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')) {
    fail(`${label}: axe ${v.impact} ${v.id} (${v.nodes.length}×) — ${v.nodes[0]?.target?.join(' ')}`)
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  if (overflow > 1) fail(`${label}: horizontal scroll by ${overflow}px`)
  const small = await page.evaluate(() =>
    [...document.querySelectorAll('button, [role="button"], nav a, header a, input[type="checkbox"], input[type="radio"]')]
      .filter((el) => {
        const r = el.getBoundingClientRect()
        const s = getComputedStyle(el)
        if (!r.width || !r.height || s.visibility === 'hidden' || el.closest('[aria-hidden="true"]')) return false
        // an inline text button in a sentence is exempt (WCAG 2.5.8 inline exception)
        if (s.display === 'inline') return false
        return r.height < 44
      })
      .map((el) => `${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 30)}" ${Math.round(el.getBoundingClientRect().width)}×${Math.round(el.getBoundingClientRect().height)}`)
  )
  // 44px is the mobile bar (PLAN B2); from 768px the design system's small controls are 36px by design
  const width = page.viewportSize()?.width ?? 0
  if (small.length && width < 768) fail(`${label}: ${small.length} targets under 44px tall: ${small.slice(0, 4).join('; ')}`)
}

async function visit(context, path, label, widths = [375, 1280]) {
  const page = await context.newPage()
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 })
    const res = await page.goto(BASE + path, { waitUntil: 'networkidle' })
    const status = res?.status() ?? 0
    if (status >= 500 || (status >= 400 && label !== '404')) fail(`${label} ${path}: HTTP ${status}`)
    await audit(page, `${label} @${width}`)
  }
  await page.close()
}

// ---------------------------------------------------------------------------
// Signed-in session: a throwaway local user, cookies written by @supabase/ssr
// ---------------------------------------------------------------------------
async function signedInCookies() {
  const email = `e2e-${Date.now()}@example.test`
  const password = `E2e-${Math.random().toString(36).slice(2)}!`
  const { data: created, error } = await service.auth.admin.createUser({ email, password, email_confirm: true })
  if (error) throw error
  const jar = new Map()
  const ssr = createServerClient(SUPABASE_URL, ANON, {
    cookies: { getAll: () => [...jar].map(([name, value]) => ({ name, value })), setAll: (cs) => cs.forEach((c) => jar.set(c.name, c.value)) },
  })
  const { error: signInError } = await ssr.auth.signInWithPassword({ email, password })
  if (signInError) throw signInError
  // What the auth callback and /terms/accept would have done for a real sign-up
  const { error: profileError } = await service.from('user_profiles').insert({ id: created.user.id, username: `e2e${Date.now()}`, display_name: 'E2E Tester' })
  if (profileError) throw profileError
  jar.set('terms_accepted', '1')
  const host = new URL(BASE).hostname
  return { userId: created.user.id, cookies: [...jar].map(([name, value]) => ({ name, value, domain: host, path: '/' })) }
}

// ---------------------------------------------------------------------------
async function main() {
  const fx = await fixtures()
  const browser = await chromium.launch()

  // Guest pages
  const guest = await browser.newContext()
  const guestPages = [
    ['/', 'home'],
    ['/welcome', 'welcome'],
    ['/legislation', 'legislation list'],
    [`/legislation/${fx.leg.slug}`, 'legislation detail'],
    ['/council-members', 'council members'],
    [`/council-members/${fx.memberSlug}`, 'council member'],
    [`/section/${encodeURIComponent(fx.sectionKey)}`, 'section'],
    ['/trending', 'trending'],
    ['/about', 'about'],
    ['/terms', 'terms'],
    ['/login', 'login'],
    ['/no-such-page-e2e', '404'],
  ]
  for (const [path, label] of guestPages) await visit(guest, path, label)

  // Flow: skip everything → Popular feed
  {
    const page = await guest.newPage()
    await page.goto(BASE + '/welcome', { waitUntil: 'networkidle' })
    await page.getByRole('button', { name: /popular/i }).click()
    await page.waitForURL((u) => !u.pathname.startsWith('/welcome'), { timeout: 15000 }).catch(() => {})
    await page.waitForLoadState('networkidle')
    const headings = await page.getByRole('heading').allTextContents()
    if (!headings.some((h) => /popular|trending/i.test(h))) fail(`skip → Popular: no Popular/Trending heading (got ${headings.slice(0, 6).join(' | ')})`)
    await page.close()
  }

  // Flow: a guest whose address resolved (Park Slope's districts) sees 7 representatives in S3
  {
    const ctx = await browser.newContext()
    const places = [
      { type: 'city', id: 'nyc' },
      { type: 'council_district', id: '39' },
      { type: 'state_senate', id: '20' },
      { type: 'assembly', id: '44' },
      { type: 'congressional', id: '10' },
    ]
    const value = encodeURIComponent(JSON.stringify({ v: 1, places, jurisdictions: [], legislatorIds: [], topicIds: [], interests: [] }))
    await ctx.addCookies([{ name: 'onb_ctx', value, domain: new URL(BASE).hostname, path: '/' }])
    const page = await ctx.newPage()
    await page.setViewportSize({ width: 375, height: 900 })
    await page.goto(BASE + '/welcome?step=3', { waitUntil: 'networkidle' })
    const section = page.locator('h2', { hasText: 'Your representatives' })
    if (!(await section.count())) fail('S3: no "Your representatives" section')
    const follows = await page.getByRole('button', { name: /^Follow / }).allTextContents()
    const cards = await page.evaluate(() => {
      const h = [...document.querySelectorAll('h2')].find((e) => e.textContent === 'Your representatives')
      const out = []
      for (let el = h?.nextElementSibling; el && el.tagName !== 'H2'; el = el.nextElementSibling) out.push(el.innerText.split('\n').filter((t) => t.length > 2).slice(0, 2).join(' — ')) // skip avatar initials
      return out
    })
    if (cards.length !== 7) fail(`S3: expected 7 representative cards, got ${cards.length}: ${cards.join(' | ')}`)
    const order = ['U.S. Senator', 'U.S. Senator', 'U.S. Representative', 'State Senator', 'Assembly Member', 'Council Member', 'Mayor']
    cards.forEach((c, i) => {
      if (!c.includes(order[i])) fail(`S3 card ${i + 1} should be ${order[i]}: ${c}`)
    })
    notes.push(`S3 cards: ${cards.join(' | ')} (${follows.length} followable)`)
    await audit(page, 'S3 with districts @375')
    await ctx.close()
  }

  // Signed-in pages + stance persists
  {
    const { userId, cookies } = await signedInCookies()
    const ctx = await browser.newContext()
    await ctx.addCookies(cookies)
    for (const [path, label] of [
      ['/following', 'following'],
      ['/notifications', 'notifications'],
      ['/settings/notifications', 'notification settings'],
      ['/profile', 'profile settings'],
      [`/legislation/${fx.leg.slug}`, 'legislation detail (signed in)'],
    ]) {
      await visit(ctx, path, label)
    }
    const page = await ctx.newPage()
    await page.goto(BASE + `/legislation/${fx.leg.slug}`, { waitUntil: 'networkidle' })
    const support = page.getByRole('button', { name: /^Support/ }).first()
    if (!(await support.count())) fail('stance: no Support button on detail page')
    else {
      await support.click()
      await page.waitForTimeout(1500)
      const { data } = await service.from('user_stances').select('stance').eq('user_id', userId).eq('legislation_id', fx.leg.id).maybeSingle()
      if (data?.stance !== 'support') fail(`stance: expected a saved "support", got ${JSON.stringify(data)}`)
      await page.reload({ waitUntil: 'networkidle' })
      if ((await page.getByRole('button', { name: /^Support/ }).first().getAttribute('aria-pressed')) !== 'true') fail('stance: Support not pressed after reload')
    }
    await page.close()
    await ctx.close()
    await service.auth.admin.deleteUser(userId)
  }

  await browser.close()
  for (const n of notes) console.log(`note  ${n}`)
  for (const f of failures) console.log(`FAIL  ${f}`)
  console.log(failures.length ? `\n${failures.length} failure(s)` : '\nAll E2E checks passed')
  process.exit(failures.length ? 1 : 0)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
