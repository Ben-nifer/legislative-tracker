# Local development: Supabase stack, seed, app, E2E

Everything here runs without live credentials. The live DB is never touched:
`scripts/dev/local-db.sh` refuses any database URL that isn't `127.0.0.1`/`localhost`.

## 1. The stack

A local Supabase stack (Postgres 17 + pgvector + PostGIS, Auth, PostgREST, Storage)
runs in Docker, started once with the Supabase CLI:

```bash
mkdir -p ~/sbstack && cd ~/sbstack && npx supabase@2 init && npx supabase@2 start
```

| What | Where |
|---|---|
| API (PostgREST/Auth) | `http://127.0.0.1:54321` |
| Postgres | `postgresql://postgres:postgres@127.0.0.1:54322/postgres` |
| DB container | `supabase_db_<project>` (override with `LOCAL_DB_CONTAINER`) |

The harness uses the host `psql` when it can reach the port, else `docker exec` into the container.

## 2. Harness commands

| Command | What it does |
|---|---|
| `npm run db:reset` | Wipes `public` (keeps the schema, its grants and default privileges), drops the feedback storage bucket, truncates `auth.users`, runs `scripts/dev/drift.sql`, applies **every** `supabase/migrations/*.sql` in order (`ON_ERROR_STOP`, one transaction per file, ✓/✗ per file), then `scripts/dev/drift-post.sql`. |
| `npm run db:seed` | Loads `supabase/seed/*.sql[.gz]` (delete-then-insert, re-runnable). |
| `npm run rank:local` | Runs the widget precompute against the local stack (fills `item_importance` + `widget_cache`, ~2 s). Run after every seed. |
| `npm run db:verify -- supabase/migrations/030_x.sql` | Applies the given files inside `BEGIN … ROLLBACK`: proves a new migration applies on top of the current DB and changes nothing. Use this on a shared stack. |
| `npm run db:env` | Prints `.env` lines for the local stack (demo keys, not secrets). |
| `bash scripts/dev/local-db.sh status` | Row counts of the main tables. |
| `bash scripts/dev/local-db.sh psql` | psql on the local DB. |
| `bash scripts/dev/with-local-env.sh <cmd…>` | Runs any command with the local env (vars already set win). |

Fresh stack from zero: `npm run db:reset && npm run db:seed && npm run rank:local`. `reset` applies every migration
in `supabase/migrations/`, including 030 (retrieval v3, `ranking_config` v3 active) and 031 (final topic list); the seed
holds the pre-031 topics and no state/federal people (it deletes and reloads legislators and sources), so `db:seed` re-applies
the data migrations listed in `SEED_REAPPLY` (028, 029, 031) after loading.

**Shared stack etiquette:** when several agents/people use one stack, don't `reset` without telling them. Use `db:verify` for your own migrations; it rolls back.

## 3. The seed (real data, no user data)

`supabase/seed/` is a read-only slice of the live DB taken 2026-12-01:

| File | Contents |
|---|---|
| `10_reference.sql` | NYC Council legislature, sources, 27 topics + topic embeddings, 222 legislators, 99 committees + memberships, live `ranking_config` weights, the 20-row phrase cache (`interest_phrases` with vectors) |
| `20_legislation.sql.gz` | 3,403 `legislation` rows with history (18k actions), sponsorships, topic tags, the 83 `events` |
| `30_content.sql.gz` | **Every live `content_items` row (3,601)** + 40 dead ones, with places, people, topics and **embeddings** |

- **No user data:** no `user_profiles`, auth users, emails, stances, comments, bookmarks, follows or impressions. So Trending is empty and engagement importance is 0 locally.
- **Vectors** are int8-quantized at export (per-vector max-abs scale) and decoded in SQL; cosine similarity matches live to ±0.0003. Precompute on the seed reproduces live's item count (3,601 scored).
- Not seeded: `neighborhoods` geometry (the "Nearby" top-up and the neighborhood map are empty), `local_proposals` and their detail tables (proposal pages 404), `community_districts`.
- Rebuild the seed: run the queries in `scripts/dev/export-seed.sql` against live (read-only), merge the JSON as described there, then `node scripts/dev/build-seed.mjs live-slice.json`.

## 4. Running the app locally

```bash
bash scripts/dev/with-local-env.sh npx next build
bash scripts/dev/with-local-env.sh npx next start -p 3103
```

`db:env` sets `NEXT_PUBLIC_FLAG_NEW_ONBOARDING=true`, so `/` redirects a new guest to `/welcome`.
Checked against the seed: `/`, `/welcome`, `/legislation/<slug>`, `/section/topic:housing`,
`/section/jurisdiction:city`, `/legislation`, `/council-members`, `/trending` all return 200 with real data.

What doesn't work locally: anything that calls Voyage, Anthropic, Legistar, Geoclient or Upstash
(no keys; the network only reaches package registries and GitHub). Typed interests resolve only for the
20 cached phrases (e.g. "rats", "street trees", "park slope bike lanes"); a new phrase needs Voyage.

### Recommendations eval and smoke tests

| Command | What |
|---|---|
| `npm run eval:recs` | Offline retrieval eval on the seeded data (`docs/engineering/recs-eval-2026-12.md`); `-- --pool`, `-- --sweep`, `-- --parity` |
| `bash scripts/dev/with-local-env.sh tsx scripts/dev/smoke-interests.ts ["phrase" …]` | Ranks cached typed phrases on demand through `resolveInterest` (no Voyage) and prints the top items + timing |

## 5. E2E / screenshots

Chromium + Playwright are available (`require('playwright')`). Start the app as above, then drive
`http://127.0.0.1:<port>`. Example: visit `/welcome`, skip every step, then `/` shows the
"Popular right now" feed (New York City widget from `widget_cache`).

## 6. Known drift: live DB vs migrations

Found by diffing `information_schema.columns` and `pg_extension`/`pg_type` (2026-12-01).
Handled by the harness, **not** by editing old migrations:

| Drift | Handled in |
|---|---|
| PostGIS lives in schema `extensions` live (026/027 need it) | `drift.sql` creates it before migrations |
| `notification_type` enum exists live (018 alters it); `notifications.type` is that enum live, text locally | `drift.sql` creates the enum; column stays text locally |
| `002` uses `create policy if not exists`, which Postgres never accepted | `local-db.sh` rewrites it to drop-if-exists + create when applying |
| `legislatures.level` = `municipal` live (001's check allows city/state/federal) | `drift-post.sql` widens the check |
| `legislation.type` is a nullable enum live (Land Use rows have none) | `drift-post.sql` drops NOT NULL |
| `committees` has `slug`, `legistar_body_id` live (001: `legistar_id`) | `drift-post.sql` adds them + unique index (the Legistar sync upserts on it) |
| Enums live vs text locally: `user_stances.stance`, `comments.stance_context` (`stance_type_old`), `engagement_events.event_type`, `legislation.type` | Not mirrored (text accepts the same values) |
| Extra local-only columns: `legislation.legistar_id`/`last_action_text`, `events.legistar_id`, `legislation_history.legistar_id`, `updated_at` on a few tables; `legislators.district` is int locally, text live | Harmless; not mirrored |

All tables from migration 020 onward (content layer, embeddings, ranking, widgets, places) match live exactly.
