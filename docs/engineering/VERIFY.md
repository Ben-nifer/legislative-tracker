# Definition of done

Run what applies to your change, in this order, and paste the results into your report or PR.

## Always

| Check | Command | Passes when |
|---|---|---|
| Unit tests | `npm test` (vitest: `src/**/*.test.ts`, `scripts/**/*.test.ts`) | all green; snapshot changes are intentional and explained |
| Types | `npm run typecheck` (`tsc --noEmit`) | no errors |
| Lint | `npx eslint <files you touched>` (whole repo: `npm run lint`) | no new errors or warnings in your files |
| Build | `bash scripts/dev/with-local-env.sh npx next build` | exits 0 (no network fetches at build time) |

## When you touch…

| Area | Also run | Passes when |
|---|---|---|
| **A migration** | `npm run db:verify -- supabase/migrations/0NN_x.sql` on the shared stack; `npm run db:reset` on your own stack | applies cleanly, and applies **twice** (re-runnable: `if not exists`, `create or replace`, guarded `do $$` blocks, `on conflict do nothing`) |
| Ranking, embeddings, `ranking_config` | `npm run eval:recs` (and `-- --parity` if you changed SQL candidates) | the shipping bar in `docs/engineering/recs-eval-2026-12.md`: ≥ 10% relative nDCG@10, ≥ 30% less junk in the visible top 5, no query down > 0.10, 0 unjudged items in any top 10 (judge new ones with `-- --pool`) |
| Ranking code | the neutrality guard tests | still pass: party, ideology and stance direction are never read |
| An adapter | its fixture test; a second run writes 0 | every source status maps to a stage, 0 unmapped (see `ADDING_A_SOURCE.md`) |
| A page or component | start the app on the seeded stack (`LOCAL_DEV.md` §4), curl for 200s, Playwright screenshots at 375 px and 1280 px | no console errors; real data renders; 0 serious/critical axe violations on audited pages |
| Feed / widget behaviour | `npm run rank:local`, then the page | widgets fill from `widget_cache`; `bash scripts/dev/with-local-env.sh tsx scripts/dev/smoke-interests.ts` for typed phrases |

## Rules

- **Never apply a migration to the live Supabase project** without the product owner's explicit approval (CLAUDE.md). Live access is read-only for agents; list migrations that need approval in your report.
- **Done log.** When you finish a phase, add a short entry to the plan's Done log (recommendations plan §14, build plan §13) **before committing**: what shipped, decisions the plan didn't cover, what's left open.
- **[DECIDED] items are final.** Ask before deciding anything a plan doesn't cover; record what you decided.
- Commit in small logical commits; don't push unless asked.
- Don't put model names or IDs in commits or code comments.
- Don't commit `.env*` files (ignored) or anything with user data.
