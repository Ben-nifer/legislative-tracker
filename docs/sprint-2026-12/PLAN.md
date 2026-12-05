# Sprint 2026-12 — Complete onboarding data, app-wide design system, better recommendations

**Owner:** Master Agent (PM) · **Started:** 2026-12-01 · **Branch:** `claude/onboarding-embeddings-ux-2y23bt`
**Builds on:** `recommendations-planv1.2.md` (Phases 1–4 done), `onboarding-build-planv1.1.md` (B1–B4 done), `onboarding-spec.md` v1.2.

The product owner asked for an autonomous session with three objectives. This plan turns them into
workstreams with owners, file boundaries and a measurable bar each feature must clear before it ships.

---

## 0. Constraints found at kickoff (they shape everything below)

| Constraint | Consequence |
|---|---|
| **No migration may be applied to the live Supabase project without the product owner's explicit approval** (CLAUDE.md) | Every schema/data change ships as a migration file, verified on a **local Supabase stack**, and listed under "Needs approval" in the Done logs. Live DB is **read-only** this session. |
| The container's network reaches only package registries, GitHub and Docker Hub — **not** Legistar, NYC Open Data, NY Senate, Congress.gov or Voyage | Adapters are built against **recorded fixtures** taken from documented API shapes; new sources ship **disabled** until their API keys exist. Real legislator rosters come from GitHub (`openstates/people`, `unitedstates/congress-legislators`). |
| No API keys in the container (Voyage, Anthropic, Supabase service role) | Recommendation changes are evaluated **offline in SQL against the real stored embeddings** (read-only), not by re-embedding. Changes that need a re-embed are built, unit-tested, and measured after deploy. |
| A local Supabase stack (Postgres 17 + pgvector + PostGIS, Auth, PostgREST) runs in Docker here | The app can be run **end-to-end locally** against all migrations plus a sample of real data, for Playwright/axe QA. |
| Live DB drift: `notification_type` enum and the `extensions` schema for PostGIS exist live but not in migrations | Local harness creates them first (documented as drift, not "fixed" in old migrations). |

## 1. Objectives → success metrics

### Objective A — Data sources that make onboarding complete (Data agent)

Today S2 shows Federal and New York State as "Coming soon", and S3 shows 5 of 7 representative cards as "Coming soon".

| Feature | Success bar |
|---|---|
| **A1. State + federal representatives** (OpenStates NY roster, `unitedstates/congress-legislators`) | Every NYC State Senate, Assembly and Congressional district in `places` resolves to **exactly one** current member (100%, checked by a test over the seed). For a resolved NYC address, S3 shows **7 real representatives** (2 U.S. Senators, U.S. Rep, State Senator, Assembly Member, Council Member, Mayor), ordered federal → local, party as text. Seed is reproducible from a script; migration applies cleanly on the local stack. |
| **A2. NY State Legislature adapter** (NY Senate Open Legislation API v3, both chambers) | Implements the §4.1 contract; fixture tests cover **every** status → stage mapping with 0 unmapped statuses; places = `state:NY` + sponsor's district; people linked to A1 records; idempotent (second run writes 0). Ships **disabled** until `NYSENATE_API_KEY` exists. |
| **A3. U.S. Congress adapter** (Congress.gov API v3) | Same bar as A2, with a documented relevance filter (which federal bills a NYC resident sees). Ships **disabled** until `CONGRESS_API_KEY` exists. |
| **A4. Levels switch on by themselves** | Coverage registry + S2/S3 + politician widgets behave correctly in both states (no content yet → "Coming soon"; content → live), proven by tests. Following a state/federal rep before their bills exist shows a "fills in once we cover…" section, never an empty box. |

### Objective B — Consistent, best-in-class UX/UI (UX agent)

Today onboarding + home use the civic theme (light, teal, Inter/Space Grotesk); every other page keeps the old dark NYC theme, so users hit a style jump (build plan Q1).

| Feature | Success bar |
|---|---|
| **B1. Design system** — civic tokens + shared primitives (Button, Card, Chip/Badge, StatusPill, SectionHeader, EmptyState, Skeleton, Avatar, PageShell), documented | Every text/background token pair used for text meets **WCAG AA 4.5:1** (automated test). One source of truth for colors: restyled pages use tokens, **0** raw `slate-*`/`indigo-*` dark-theme classes left in them (grep check). A `/dev/design` gallery renders every primitive. |
| **B2. App-wide civic shell** — one header, mobile bottom nav, footer, on every page | Same header on home, legislation, council members, search/trending, profile. **No horizontal scroll at 375 px**; tap targets **≥ 44 px**; mobile header no longer wraps (open item from B2). |
| **B3. Core pages restyled** — legislation list + detail, council member list + profile, "See all" section page, trending | **0 serious/critical axe violations** on each audited page (local E2E). Before/after screenshots at 375 px and 1280 px. No feature regressions (stance, bookmark, comments, follow still work). |
| **B4. Readable titles** | Cards never show the raw "A Local Law to amend the administrative code…" boilerplate as a headline when no AI headline exists (pure function, unit-tested on real titles, wording approved by the Government Expert). |

### Objective C — Better recommendations from the embeddings (Senior Engineer)

| Feature | Success bar |
|---|---|
| **C1. Offline evaluation harness** — labeled query set (topic chips + typed phrases a New Yorker would type), graded relevance judgments, metrics script runnable against the live DB read-only | Query set ≥ 30 queries incl. ≥ 5 "no good match" queries; judgments documented with a rubric (from the Government Expert). Reports nDCG@10, P@5, junk rate in the visible top 5, empty-widget correctness, near-duplicate rate, latency. |
| **C2. Retrieval improvements** (candidates: hybrid lexical + vector fusion, adaptive similarity floor, topic prototype vectors from tagged items, MMR de-duplication; boilerplate-free embedding text) | Ship only what beats baseline: **≥ 10 % relative nDCG@10**, **≥ 30 % fewer junk items in the visible top 5**, **no query regresses by > 0.10 nDCG@10**, and the §7.4 latency budgets hold. Weights/params live in a new `ranking_config` version (rollback = re-activate v2). |
| **C3. AI-coding workflow** — docs structure, area READMEs ("how to add an adapter"), local DB harness, verification checklist | A new agent can run tests, the local stack and the eval with commands from the docs alone. CLAUDE.md points to them and stays accurate. |

### Cross-cutting bar (QA agent)

`npm test`, `tsc --noEmit`, `npm run lint` (no new errors) and `next build` pass; all new migrations apply on a fresh local stack in order; local E2E (Playwright + axe) for: skip-everything → Popular feed; full onboarding as a guest with an address → 7 reps in S3; home page; legislation detail; mobile 375 px. Each objective's bar is re-checked by QA, not just by its author.

## 2. Team and ownership

| Agent | Owns (may edit) | Must not edit |
|---|---|---|
| **Government Expert** | `docs/sprint-2026-12/gov-expert-brief.md` | code |
| **Data agent** | `src/lib/ingest/**`, `src/lib/onboarding/data/representatives.ts`, `src/components/onboarding/flow/StepPoliticians.tsx` (logic), `scripts/seed-representatives.ts`, new adapters' fixtures, migrations **028–029** | `globals.css`, `src/components/ui/**`, ranking/embeddings |
| **UX agent** | `src/app/globals.css`, `src/components/ui/**` (new), `src/components/layout/**`, page components under `src/app/(public)/**` and `src/app/(auth)/**` (presentation only), `src/app/dev/**`, `docs/design-system.md` | `src/lib/**` except a new `src/lib/display/**`; no migrations |
| **Senior Engineer** | `src/lib/ranking/**`, `src/lib/embeddings/**`, `src/lib/feed/**` (ranking parts), `scripts/eval/**`, `scripts/dev/**`, `docs/engineering/**`, area READMEs, migrations **030–031**, local-stack config | UI components |
| **QA agent** | tests, `e2e/**`, bug fixes anywhere (smallest change, noted in report) | scope changes |
| **Master (PM)** | this plan, conflict rulings, merges, Done logs, CLAUDE.md pointer section | — |

**Conflict rule:** when two agents need the same file, the owner above edits it; the other describes the change in their report and the Master applies it during merge. The Government Expert's brief is the tie-breaker on content and wording; the Senior Engineer is the tie-breaker on architecture and data modeling; the Master decides everything else.

## 3. Sequence

1. Government Expert brief (content, wording, which state/federal items matter, eval queries + rubric).
2. In parallel, isolated worktrees: Data agent · UX agent · Senior Engineer.
3. Master merges; QA agent runs the full bar on the merged branch and fixes what it finds.
4. Master writes the Done-log entries, updates CLAUDE.md, pushes.

## 4. Decisions made at kickoff (Master)

| # | Decision | Why |
|---|---|---|
| M1 | **Resolve build-plan Q1: the civic look becomes the app-wide look** (B5 limited it to onboarding + home "for now"). Old dark theme retired on restyled pages. | Objective B explicitly asks for consistency; the style jump is the #1 inconsistency. |
| M2 | **State/federal reps are real and followable before their bills exist.** Their section shows "Coming soon — fills in once we cover New York State" (same pattern as uncovered typed places, D26). | Knowing who represents you is useful on its own; it mirrors an existing decided pattern; it avoids a dead toggle. |
| M3 | New sources ship **disabled** until keys exist, exactly like `nyc-local-proposals` did in B3. | Can't call those APIs from here; no surprise writes on deploy. |
| M4 | Recommendation changes are **gated by the offline eval**; anything that doesn't clear §1-C2's bar is documented and not shipped. | "Optimized" must be measured, not asserted. |
| M5 | ~~Nothing is written to the live DB this session (reads only).~~ **Updated 2026-12-01: the product owner approved executing SQL and applying migrations 028–031.** The Master applies them after merge and after QA verifies them in order on a fresh local stack; agents keep the live DB read-only. Each migration is applied separately, with post-apply checks. | Explicit approval; staged so nothing half-built reaches production. |
| M6 | **028–029 wait until this branch's code is deployed to production; 030–031 can go first.** Production (`main`) looks up council members by district number alone (`profile.ts`, `council-members` list, `scrape-districts.ts`); 028 adds state/federal legislators whose district numbers overlap, so applying it before the Data agent's council-scope fix ships would list ~240 extra people as council members, break the address → council member lookup, and let the district scraper write council data onto state senators. 030 (v3 = v2 weights + a `retrieval` block, additive functions/column) and 031 (topic merges) aren't read in a harmful way by production code. | Found during merge (2026-12-01). |

## 5. Outcome (2026-12-03)

| Bar | Result |
|---|---|
| A1–A4 data | ✅ 240 state/federal members; every NYC district → 1 member (SD 12 vacant, as recorded); S3 shows 7 reps in order (E2E); adapters fixture-tested, disabled until keys exist |
| B1–B4 UX | ✅ 50/50 token pairs ≥ 4.5:1; 17 pages × 2 widths with 0 serious/critical axe issues incl. signed-in; no horizontal scroll at 375 px; 44 px mobile tap targets; readable titles |
| C1–C3 recs | ✅ nDCG@10 +83%, junk −70%, worst query −0.076, 0 unjudged; docs + local harness + eval runnable from the docs |
| Cross-cutting | ✅ 359 unit tests, tsc, build, lint (no new problems), migrations 001–031 fresh + 028–031 re-runnable, `npm run e2e` |
| Gov-expert review | ✅ all 13 items addressed (4.5 re-tag needs the Anthropic key: open) |
| Live DB | ✅ 030 + 031 applied 2026-12-03 with post-apply checks; pre-031 backup in `backup_2026_12`. ⏸ 028–029 after deploy (M6). Applied for a preview on 2026-12-05 and rolled back the same hour: preview and prod share one DB, so M6 means *production* deploy |

The Data, Senior Engineer and QA agents were stopped mid-sprint; the Master finished their remaining review fixes and the QA pass directly (product owner's choice).
