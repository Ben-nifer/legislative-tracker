# src/lib/ingest — content layer

Turns every data source into rows of `content_items` (+ places, people, topics). Plan: recommendations plan §3–4.
How to add a source: `docs/engineering/ADDING_A_SOURCE.md`.

| File | What |
|---|---|
| `types.ts` | `SourceAdapter` / `NormalizedItem` contract, stage and place unions |
| `run.ts` | Shared runner: resolves legislature/people/topics, hashes, upserts via `upsert_content_items()`, prunes full-scan sources (max 25% per run), skips disabled sources |
| `index.ts` | Registered adapters, in the order the daily `ingest-content` cron runs them |
| `adapters/nyc-legistar.ts` | NYC Council: Intros → bill, Resolutions → resolution, Land Use → project, Oversight T-items → hearing; stage mapping table |
| `adapters/nyc-local-proposals.ts` | ZAP ULURP + DOT projects → neighborhood items tagged to NTAs |
| `land-use-locations.ts` | Land Use item → ZAP project / tax lots / address → NTA codes |

**Invariants**
- Adapters are pure mappers and never touch the DB; only `run.ts` writes.
- `content_hash` = title + summary (a change re-embeds); `ingest_hash` = the whole normalized item (unchanged → no write).
- Every source status maps to a stage; dead items set `isDead` and leave every widget except Tracked.
- New sources ship with `sources.enabled = false` until their keys exist.

**Test:** `npx vitest run src/lib/ingest` (fixture → `NormalizedItem`, every status mapped).
A real run needs the source APIs (not reachable from agent sandboxes); the seeded local stack already holds the live
content (`docs/engineering/LOCAL_DEV.md`).
