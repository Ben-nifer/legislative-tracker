# Engineering docs

| Doc | Read it when |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | You need the map: ingest → content_items → embeddings → precompute → widget_cache → getFeed → UI |
| [LOCAL_DEV.md](LOCAL_DEV.md) | Running the local Supabase stack, seeding real data, starting the app, E2E, known live-vs-migrations drift |
| [VERIFY.md](VERIFY.md) | Before you call anything done (tests, types, lint, build, migration verify, eval, screenshots, Done log) |
| [ADDING_A_SOURCE.md](ADDING_A_SOURCE.md) | Writing a new adapter (contract, fixtures, stage mapping, disabled by default, coverage) |
| [recs-eval-2026-12.md](recs-eval-2026-12.md) | Changing retrieval or ranking parameters: the eval, its numbers and why v3 looks the way it does |

Area READMEs: `src/lib/ingest/README.md`, `src/lib/embeddings/README.md`, `src/lib/ranking/README.md`.
