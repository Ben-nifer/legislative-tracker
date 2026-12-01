// First full load for the state and federal sources (sprint 2026-12 A2/A3).
// The daily cron only reads change feeds; it refuses to start without a
// watermark, which this script sets when it finishes.
//
//   npx tsx --env-file=.env.local scripts/backfill-legislature.ts ny [--session 2025]
//   npx tsx --env-file=.env.local scripts/backfill-legislature.ts us [--congress 119]
//
// Needs NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY, and NYSENATE_API_KEY
// (ny, ~20k requests, ~40 min at 10 req/s) or CONGRESS_API_KEY (us, ~10–15k
// requests paced under 5,000/h, ~3 h). The source must be enabled first
// (migration 029 creates it disabled). Safe to re-run: unchanged items are skipped.
//
// After a session ends, re-run once for it so its bills get their final stage
// ("Session ended"): `ny --session 2025` on 2027-01-02, `us --congress 119` on 2027-01-04.

import { createClient } from '@supabase/supabase-js'
import { createNyLegislatureAdapter } from '../src/lib/ingest/adapters/ny-legislature'
import { createUsCongressAdapter } from '../src/lib/ingest/adapters/us-congress'
import { runIngest } from '../src/lib/ingest/run'
import type { SourceAdapter } from '../src/lib/ingest/types'

function arg(name: string): number | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 ? Number(process.argv[i + 1]) : undefined
}

async function main() {
  const which = process.argv[2]
  if (which !== 'ny' && which !== 'us') {
    console.error('Usage: scripts/backfill-legislature.ts ny|us [--session YYYY] [--congress N]')
    process.exit(1)
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set')
  const supabase = createClient(url, key)

  const session = arg('session')
  const congress = arg('congress')
  const adapter: SourceAdapter<unknown> =
    which === 'ny'
      ? (createNyLegislatureAdapter(supabase, { mode: 'full', sessions: session ? [session] : undefined }) as SourceAdapter<unknown>)
      : (createUsCongressAdapter(supabase, { mode: 'full', congresses: congress ? [congress] : undefined }) as SourceAdapter<unknown>)

  const started = Date.now()
  const result = await runIngest(supabase, adapter)
  console.log(`✅ ${result.source}: ${result.written} written, ${result.unchanged} unchanged, ${result.skipped} skipped of ${result.seen} read, ${result.removed} removed`)
  if (result.unresolvedPeople) console.warn(`⚠️  ${result.unresolvedPeople} sponsor links had no legislator_external_ids match (former members, other states)`)
  console.log(`Done in ${((Date.now() - started) / 60000).toFixed(1)} min`)
}

main().catch((err) => {
  console.error('❌ Backfill failed:', err instanceof Error ? err.message : err)
  process.exit(1)
})
