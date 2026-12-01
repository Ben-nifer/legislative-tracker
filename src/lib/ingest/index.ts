import type { SupabaseClient } from '@supabase/supabase-js'
import { createNycLegistarAdapter } from './adapters/nyc-legistar'
import { createNycLocalProposalsAdapter } from './adapters/nyc-local-proposals'
import { createNyLegislatureAdapter } from './adapters/ny-legislature'
import { createUsCongressAdapter } from './adapters/us-congress'
import { runIngest } from './run'
import { resolveLandUseLocations } from './land-use-locations'
import type { IngestResult, SourceAdapter } from './types'

// Every registered source, by the cron that runs it. Adding a source = one
// adapter file + one line here + a row in the sources table.
type AdapterFactory = (supabase: SupabaseClient) => SourceAdapter<unknown>

// /api/cron/ingest-content (daily, after the Legistar and ZAP/DOT syncs). Legistar
// runs first so Land Use items carry their linked ZAP proposals before the
// proposals adapter folds them away.
const DAILY: AdapterFactory[] = [
  (s) => createNycLegistarAdapter(s) as SourceAdapter<unknown>,
  (s) => createNycLocalProposalsAdapter(s) as SourceAdapter<unknown>,
  // State (sprint 2026-12 A2): its source row ships disabled (migration 029) until
  // NYSENATE_API_KEY is set and scripts/backfill-legislature.ts has run. Reads the
  // update feed only, capped so the 300 s cron keeps room for the others.
  (s) => createNyLegislatureAdapter(s, { mode: 'updates', maxRequests: 600, deadline: Date.now() + 90_000 }) as SourceAdapter<unknown>,
  // Federal (A3): same rules, CONGRESS_API_KEY; 400 requests is well under 5,000/h
  (s) => createUsCongressAdapter(s, { mode: 'updates', maxRequests: 400, deadline: Date.now() + 75_000 }) as SourceAdapter<unknown>,
]

async function runAll(supabase: SupabaseClient, factories: AdapterFactory[]): Promise<IngestResult[]> {
  const results: IngestResult[] = []
  for (const factory of factories) {
    results.push(await runIngest(supabase, factory(supabase)))
  }
  return results
}

// New Land Use items get their location first (land-use-locations.ts). A failed
// lookup leaves them on council districts for a day rather than blocking ingest.
export async function ingestAllSources(supabase: SupabaseClient): Promise<IngestResult[]> {
  try {
    await resolveLandUseLocations(supabase, { limit: 200 })
  } catch (err) {
    console.error('Land Use locations failed:', err instanceof Error ? err.message : err)
  }
  return runAll(supabase, DAILY)
}
