# Adding a data source

Everything downstream of an adapter (embeddings, ranking, widgets, coverage) only sees `content_items`, so a new
source is one adapter file, its fixtures and tests, one registry line and a `sources` row. Plan: recommendations
plan §4; examples: `src/lib/ingest/adapters/nyc-legistar.ts`, `nyc-local-proposals.ts`.

## 1. The contract (`src/lib/ingest/types.ts`)

```ts
interface SourceAdapter<Raw> {
  slug: string                                   // = sources.slug
  fetchChanged(since: Date | null): AsyncIterable<Raw>
  toContentItem(raw: Raw): NormalizedItem | null // null = skip
  fullScan?: boolean                             // every run emits the whole catalog → runner prunes the rest
}
```

- **Adapters never touch the database.** Read the API (or our own synced tables) and return `NormalizedItem`s. The
  runner (`run.ts`) resolves legislature slug, people (`legislatorExternalId` → `legislator_external_ids`) and topic
  slugs, computes `content_hash` (title + summary → re-embed) and `ingest_hash` (whole item → skip unchanged), and
  writes through `upsert_content_items()` in one transaction.
- `toContentItem` is **pure**: no I/O, no clock (pass dates in the raw record). That's what makes fixture tests possible.
- Pick `itemType`, `jurisdictionLevel`, `places` (`city`, `council_district`, `neighborhood` NTA code, `state_senate`,
  `assembly`, `congressional`, `state`) and `people` roles (`primary_sponsor`, `sponsor`, `actor`) from the existing
  unions; adding a value means a migration (check constraints in 020).

## 2. Stage mapping (§5.2)

Map **every** status string the source can emit to one of `introduced · in_committee · hearing_scheduled ·
passed_committee · passed_chamber · enacted · vetoed · dead`, and set `isDead` for withdrawn/expired/failed items.
Keep the mapping as a table in the adapter, keep the raw string in `statusRaw`, and test that the set of unmapped
statuses is empty. Card labels are level-aware (`src/lib/feed/display.ts`): for state/federal items set
`metadata.chambers_passed` (`senate`/`assembly`/`house`) and `metadata.at_executive` so cards can say "Passed the
Senate" or "Awaiting the Governor" instead of the NYC "Awaiting the Mayor".

## 3. Fixtures and tests

- Record real responses (or documented API shapes when the API isn't reachable) under `src/lib/ingest/adapters/fixtures/`
  or next to the test. No secrets, no personal data beyond public officials.
- `adapters/<slug>.test.ts`: fixture → expected `NormalizedItem`s, every status → stage, places/people as expected,
  `toContentItem` returns `null` for out-of-scope records.
- Idempotency: running the adapter twice over the same input writes 0 the second time (the runner's `ingest_hash`).

## 4. Register it, disabled by default

1. `src/lib/ingest/index.ts`: add the factory to the cron list that should run it.
2. A migration inserting the `sources` row with **`enabled = false`** (`on conflict (slug) do nothing`), plus any
   `legislator_external_ids` mapping it needs. New sources ship disabled until their API keys exist (sprint decision M3);
   the runner skips disabled sources.
3. Secrets go in Vercel/`.env.local` (`<NAME>_API_KEY`), never in code or migrations.

## 5. What lights up by itself

- **Coverage registry** (`coverage_levels()`, migration 026; `src/lib/onboarding/data/coverage.ts`): a level is live
  once it has content, so onboarding S2/S3 cards and the Federal/State widgets switch from "Coming soon" automatically.
- **Embeddings**: the next embed run embeds the new items (hash changed / missing).
- **Ranking**: the next precompute scores them; jurisdiction widgets for a new level appear once the level has items.
  Topic chips pick them up through tags (`topicSlugs`, or the summarizer) and topic contrast.

## 6. Checklist

- [ ] `toContentItem` pure; fixtures committed; every status mapped; dead items flagged
- [ ] places and people resolve (check `IngestResult.unresolvedPeople/unresolvedTopics` on a local run)
- [ ] second run writes 0
- [ ] `sources` row added disabled; key documented in CLAUDE.md "Environment Variables"
- [ ] `docs/engineering/VERIFY.md` checks pass; Done-log entry written
