# src/lib/ranking — shared widget ranking

Scores every shared widget once (daily cron `rank-widgets`) into `widget_cache`. Plan: recommendations plan §6;
retrieval v3 and its evidence: `docs/engineering/recs-eval-2026-12.md`.

| File | What |
|---|---|
| `score.ts` | **Pure** scoring: importance (§6.2), recency (§6.3), widget formulas (§6.4), `topicRelevance` (v2 floor, or v3 adaptive floor + lexical gate + topic contrast), sponsor cap + near-duplicate suppression (§6.5) |
| `precompute.ts` | The job: loads inputs (`ranking_item_inputs`), ranks jurisdiction / place / chip / typed-interest / politician / trending widgets, writes `item_importance` + `widget_cache`. `rankInterestWidget` is also the on-demand path for a new typed phrase |
| `config.ts` | The active `ranking_config` row (weights + params; v3 adds `params.retrieval`) |
| `retrieval.ts` | `RETRIEVAL_V3` (must equal the JSON in migration 030; a test checks) and `lexicalText()` |
| `politicians.ts` | Onboarding S3 "Active in your jurisdictions" (§6.7) |

**Invariants**
- **Party, ideology and stance direction are never read.** SQL inputs don't select them; guard tests (`ranking.test.ts`,
  `retrieval.test.ts`) fail if any ranking function touches those fields.
- Scoring is deterministic given inputs, config and `now` (snapshot tests).
- No `params.retrieval` ⇒ exactly v2 behaviour (rollback = re-activate the v2 `ranking_config` row).
- D24/D25 weights are [DECIDED]; tune floors/margins in `ranking_config`, then re-run the eval before activating.
- SQL returns candidates and signals; TypeScript decides who qualifies and in what order.

**Test:** `npx vitest run src/lib/ranking`. **Measure:** `npm run eval:recs` (local seeded stack, or `DATABASE_URL` to a
read-only live connection). **Run:** `npm run rank:local` against the local stack.
