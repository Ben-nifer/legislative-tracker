# Architecture: from a source to a card on the home page

The product rules live in `recommendations-planv1.2.md` (content, embeddings, ranking) and
`onboarding-build-planv1.1.md` (screens, widgets). This page is the map of the code.

```
 sources (APIs, our own tables)
   │  adapters: fetchChanged() → toContentItem()          src/lib/ingest/adapters/*.ts
   ▼
 runIngest(): resolve people/topics/legislature, hash,     src/lib/ingest/run.ts
              upsert_content_items() (one transaction)     migration 020
   ▼
 content_items (+ _places, _people, _topics)               one row per bill / resolution / hearing / project
   │  embed job: items whose content_hash changed          src/lib/embeddings/embed-content.ts
   ▼
 content_embeddings (voyage-3.5, 1024-d, HNSW)  topic_embeddings  interest_phrases (typed-phrase cache)
   │  precompute (daily cron rank-widgets)                 src/lib/ranking/precompute.ts
   │    1. importance per live item (§6.2)                 score.ts computeImportance  → item_importance
   │    2. every shared widget (§6.4)                      score.ts rank* + topicRelevance
   │       candidates in SQL, scoring in TypeScript        migrations 025 (v2), 030 (v3)
   ▼
 widget_cache (widget_key → top 30 items, config_version)
   │  getFeed(): the user's widgets in layout order        src/lib/feed/getFeed.ts
   │    + live Tracked / Friend activity lists
   │    + card labels (type · stage by level, context)     src/lib/feed/display.ts
   ▼
 UI: home (WidgetHome), onboarding preview (POST /api/feed), "See all" (/section/[key])
```

## Where each thing lives

| Concern | Code | DB |
|---|---|---|
| Adapter contract, runner | `src/lib/ingest/types.ts`, `run.ts`, `index.ts` (registered sources) | `sources`, `content_items*`, `legislator_external_ids` (020) |
| NYC Council (Legistar) | `src/lib/legistar/sync.ts` → `legislation`; `src/lib/ingest/adapters/nyc-legistar.ts` → `content_items` | `legislation`, `legislation_history`, `events` |
| Neighborhood items (ZAP/DOT) | `src/lib/ingest/adapters/nyc-local-proposals.ts`, `land-use-locations.ts` | `local_proposals`, `neighborhoods` (026/027) |
| Embeddings | `src/lib/embeddings/voyage.ts` (client, model), `embed-content.ts` (items + topic descriptions) | `content_embeddings`, `topic_embeddings` (020/022) |
| Typed interests | `src/lib/embeddings/interests.ts` (`resolveInterest`), `places.ts` (gazetteer + async Haiku parse) | `interest_phrases`, `places` (023) |
| Ranking | `src/lib/ranking/score.ts` (pure), `precompute.ts` (I/O), `config.ts`, `retrieval.ts` (v3 params), `politicians.ts` (S3) | `ranking_config`, `item_importance`, `widget_cache` (023, 025, 030) |
| Feed | `src/lib/feed/getFeed.ts`, `context.ts`, `display.ts`, `impressions.ts` | `feed_impressions`, `feed_clicks` |
| Onboarding plumbing | `src/lib/onboarding/**` | cookies; `coverage_levels()` (026) |

## Invariants (tested)

- **Adapters never touch the database.** They return `NormalizedItem`s; the runner writes.
- **Rankings are shared** (D22): a widget is the same for everyone; personalization = which widgets you have.
- **Neutrality**: ranking never reads party, ideology or stance direction (`ranking.test.ts`, `retrieval.test.ts` guard tests). SQL inputs never select `party`.
- **Scoring is pure TypeScript** over SQL-aggregated inputs, so snapshot and guard tests can run without a DB.
- **Weights/params live in `ranking_config`** (one active row). v3 adds `params.retrieval`; deleting it (or re-activating v2) restores v2 ranking exactly. Every cached widget records its `config_version`.
- **Request paths read caches.** Widget toggles are one `widget_cache` read; only a never-seen typed phrase costs one Voyage call + one candidate query, then it's cached (§7.4).

## Retrieval v3 in one paragraph (030, `docs/engineering/recs-eval-2026-12.md`)

Typed phrases: candidates = nearest by vector ∪ items containing the phrase's words (stored `search_tsv`); a vector-only
candidate must reach max(0.48, best − 0.12) (0.35 inside a place), a lexical one 0.35, and lexical hits get a relevance
boost. Chips: each topic has a prototype (description vector blended with the centroid of its tagged items); an item's
relevance is its *contrast* (similarity to this prototype minus its mean similarity to all prototypes), so generic items
that sit near every topic stop leaking into chips and mis-tagged items drop out. Every scored widget except politicians
pushes near-duplicates (cosine ≥ 0.95) out of the visible five, like the sponsor cap.

## Cadence

Hobby plan: every cron is daily (CLAUDE.md lists times and the Pro cadences to restore). Order: syncs → summarize →
ingest-content → embed-content → rank-widgets. A widget can be up to a day stale; typed phrases rank on demand.
