# src/lib/embeddings — vectors and typed interests

Voyage embeddings for items, topics and typed phrases, and the typed-interest flow. Plan: recommendations plan §5.

| File | What |
|---|---|
| `voyage.ts` | Client with retry/backoff; `EMBEDDING_MODEL` (`voyage-3.5`, 1024-d; the HNSW index in 020 is for this model) |
| `embed-content.ts` | Embed jobs (cron + backfill): items whose `content_hash` changed; topics whose name/description hash changed. `TOPIC_DESCRIPTIONS` = topic embedding text (Government Expert brief §4.2) |
| `interests.ts` | `resolveInterest()`: normalize → phrase cache → gazetteer place split → ≤ 1 Voyage call → ranked `interest:{phrase}` widget + related-topic suggestions |
| `places.ts` | Place gazetteer match and the async Haiku place parse (never in the request path) |
| `normalize.ts` | Phrase normalization (the cache key) |

**Invariants**
- Chip taps make **0** model calls; a typed phrase makes **at most 1** Voyage call, once ever (shared cache).
- The phrase vector is of `topic_text` (the phrase minus its place); widgets filter by the place.
- A model change = new `EMBEDDING_MODEL` + re-embed + recreate the partial HNSW index; `content_embeddings` is keyed by
  `(content_item_id, model)`, so a second model's vectors can sit alongside for an offline comparison first.
- Embedding text is `"{item_type}: {title}\n\n{summary}"`. Changing it re-calibrates every similarity threshold in
  `ranking_config` v3; re-run the eval before switching (see the deferred item in `recs-eval-2026-12.md`).

**Test:** `npx vitest run src/lib/embeddings`. Locally (no Voyage key) only the 20 cached phrases resolve:
`bash scripts/dev/with-local-env.sh tsx scripts/dev/smoke-interests.ts "rats" "street trees"`.
