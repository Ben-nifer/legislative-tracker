# Recommendation retrieval eval — December 2026 (sprint C1 + C2)

**Author:** Senior Engineer · **Date:** 2026-12-01 · **Decision:** ship **ranking_config v3** (migration `030`), keep v2 for rollback.
**Harness:** `scripts/eval/recs/` (`npm run eval:recs`). **Query set + rubric:** Government Expert brief §5 / §5.1.

## 1. Result

Real query vectors (27 queries: 7 topic chips, 10 brief phrases incl. 3 labelled paraphrase vectors, 10 more cached phrases; 5 no-match):

| | nDCG@10 | P@5 | Junk in visible top 5 | Junk rate | No-match correct | Widgets with a near-dup pair in top 5 |
|---|---|---|---|---|---|---|
| **v2 (live today)** | 0.459 | 0.445 | 70 | 59% | 60% (3/5) | 26% |
| **v3 (shipped)** | **0.838** | **0.836** | **21** | **19%** | **80% (4/5)** | **4%** |
| change | **+83% relative** | +88% | **−70%** | | +1 query | −22 pts |

Sprint bar (PLAN §1-C2): ≥ 10% relative nDCG@10 ✅ (+83%) · ≥ 30% fewer junk in visible top 5 ✅ (−70%) · no query regresses by > 0.10 nDCG@10 ✅ (worst: B02 −0.080, a paraphrase vector; B45 −0.076, a proxy) · §7.4 latency budgets hold ✅ (§6).
Proxy tier (14 more brief queries, indicative only): nDCG@10 0.211 → 0.725, junk 60 → 11.

## 2. What v3 changes (all in `ranking_config` v3 → `params.retrieval`; weights D24/D25 unchanged)

| Change | Where | Why (what the eval showed) |
|---|---|---|
| **Adaptive floor for typed phrases**: a vector-only candidate needs similarity ≥ max(0.48, best − 0.12); relevance re-mapped 0.40 → 0.60 (was 0.30 → 0.60). In a place filter the absolute floor is 0.35. | `score.ts` `topicRelevance` | The 0.30 floor admitted 3,500 of 3,601 live items, and with relevance saturating at 0.60 the visible top 5 was ordered by recency: "e-bike batteries" showed four bike-share bills; "high speed rail" showed five unrelated items. Resolves plan **Q4**. |
| **Hybrid lexical gate** for typed phrases: items containing ≥ 75% of the phrase's words (english stemming, title + summary) qualify down to similarity 0.35 and get +0.25 relevance (title) / +0.15 (summary only). "law/bill/legislation/nyc/…" are dropped from the lexical text ("housing legislation" → "housing"). | `interest_candidates()` (030), `content_items.search_tsv` + GIN | +0.018 nDCG on real vectors, +0.026 on proxies; big on exact-term phrases ("parking" +0.27, "dog runs" +0.08) at no junk cost. |
| **Topic contrast for chips**: candidates and relevance come from contrast = similarity to the topic **prototype** (½ description vector + ½ centroid of tagged items) minus the item's mean similarity to all prototypes. Tagged items below contrast 0.02 are treated as mis-tagged; untagged ones need ≥ 0.06 and to be within 0.03 of the best (0.05 for a topic with no tags yet). Relevance = contrast mapped 0 → 0.08, +0.25 if tagged. | `topic_contrast_candidates()` (030), `topicRelevance` | Topic-to-item similarities are document-to-document (every item scores ≥ 0.5), so v2 gave hundreds of items relevance 1.0 and chips showed whatever had a hearing this week: "Citywide Racial Equity Planning" in Housing, Immigration, Seniors, Budget. On the 7 real chips: nDCG@10 0.24 → 0.81, junk 21 → 4 (typed phrases: 0.56 → 0.85, junk 49 → 17). |
| **Near-duplicate suppression**: an item ≥ 0.95 cosine to one already in the visible 5 drops below the fold (like the sponsor cap). Applied to every scored widget except politicians. | `applySponsorCap(…, isNearDuplicate)`, `near_duplicate_pairs()` (030) | Widgets with a near-duplicate pair in the top 5: 26% → 4%; nDCG unchanged (+0.003). |
| **Topic list** (brief §4): 6 merges, 9 renames, 3 new chips + hidden "Street Names & Honors"; new embedding descriptions. | migration `031`, `TOPIC_DESCRIPTIONS` | Duplicate topics split tags (and would duplicate widgets). Evaluated with merged tags in **both** v2 and v3, so the merge isn't counted as a retrieval win. |

## 3. Rejected or deferred

| Candidate | Decision | Why |
|---|---|---|
| (e) Boilerplate-free embedding text ("A Local Law to amend the administrative code…" stripped, AI headline first) | **Deferred, not built** | Needs a full re-embed (no Voyage access here), so it can't be measured; and every v3 threshold was calibrated on the current vectors, so changing the vectors in the same release would invalidate them. Plan: embed the cleaned text under a second `content_embeddings.model` key (the PK allows side-by-side vectors), run this eval against it, recalibrate, then switch `EMBEDDING_MODEL`. |
| Wider relative margin (0.15) | Rejected | +junk (23 vs 21) and −0.03 nDCG. 0.12 is the first margin with no regressing query; 0.10 regressed X06 (Brooklyn bike lanes) by 0.18. |
| Absolute floor 0.45 | Rejected for 0.48 | 0.45 scored +0.04 nDCG but left "high speed rail" showing 4 unrelated items. Correct emptiness is the product requirement (brief §5). |
| Higher place floor (0.40–0.48) | Rejected | Empties place widgets whose best local match is weak (B05 Harlem → nDCG 1.0 → 0). |
| Hubness correction for typed phrases | Not pursued | The floor + lexical gate already remove the generic short-title hearings from typed widgets; no measured need. |
| Changing D25 weights (0.5/0.3/0.2) | Out of scope | [DECIDED]; v3 only changes how relevance is computed. |

## 4. Method

- **Queries** (`queries.json`): the brief's 57 (B01–B57) + X01–X10, the rest of the live phrase cache. A query is only evaluated with a vector the production path would use:
  - **real**: chips use their stored topic vector; typed phrases use their cached `interest_phrases` vector (exactly that phrase);
  - **paraphrase** (labelled): B02 uses "rent control", B05 "rent in harlem", B35 "dog parks";
  - **proxy** (indicative): centroid of 1–3 judged grade-2 items + the mean query offset of the cached phrases. Leave-one-out on the 12 cached phrases: correlation with the real query's similarities 0.45–0.89, but similarities run ~0.15 high, so absolute floors aren't meaningful for proxies. 14 proxies built (the brief's false-friend tests); **26 brief queries have no vector**: #3, 4, 14, 15, 16, 21, 22, 23, 25, 29, 30, 32, 34, 37, 38, 40, 41, 42, 47 (not evaluated) and the ∅ queries #51–57 (lexical gate checked only, §5).
- **Judgments** (`qrels.json`, 715 graded items, rubric version in the file): single judge (Senior Engineer), brief §5.1 rubric, from title + summary, ignoring topic tags, ties to the lower grade. Pool = union of every method's top 10, so **0 unjudged** items in any method's top 10.
- **Ranking** runs through production code (`rankTopic`, `applySponsorCap`) with each method's config; only candidate generation is SQL (`candidates.ts`), mirroring 024/025/030. `npm run eval:recs -- --parity` applies 030 inside BEGIN … ROLLBACK and checks its functions return the **same candidate sets** (all 24 evaluable queries: identical; contrast |Δ| = 0).
- **Pinned inputs**: now = 2026-12-01 12:00Z; importance = live `item_importance` snapshot (`fixtures/importance-2026-12-01.json`).
- **Metrics** (`metrics.ts`): nDCG@10 (gain 2^g − 1, ideal from all judged grades; queries with no relevant item excluded), P@5 (grade ≥ 1 in the 5 visible slots; empty slots count as misses), junk = grade-0 items in the visible top 5, no-match correct = ∅ query showing ≤ 1 junk item, near-dup = any pair ≥ 0.95 cosine in the visible 5.
- **Data**: the local seed holds every live content item with int8-quantized vectors (cosine ±0.0003). Checked against live (exact search, top 20 for 5 phrases): 3/5 identical, 2 differ only by ties at rank ~20.

## 5. No-match queries

Real vectors: B50 high speed rail (v2: 5 junk → v3: empty ✅), B08 Park Slope bike lanes (empty in both), X08, X10 (empty), **X09 "dog parks in queens" still shows 5 junk** (the Queens-filtered set has park items at 0.47–0.51 and no dog runs; the floor can't separate them).
Brief ∅ #51–57 have no vector; lexical gate check only (items containing all the words): electoral college, Medicare drug prices, offshore drilling, TikTok ban → 0; student loan forgiveness → 1 (a student-loan counseling program, grade 1); farm bill → 5 ("farm" after dropping "bill"; mostly 0-grade, would still need similarity ≥ 0.35); **social security → 7 real Social Security resolutions**, so #52 is not a no-match query in today's corpus (brief expectation to revise).

## 6. Latency

| Path | v2 | v3 |
|---|---|---|
| Typed phrase candidates (request path on a cache miss) | `match_interest_items` live: 53 ms warm, 6.6 s cold | `interest_candidates` local: median 24 ms, p95 98 ms across the 24 queries; live estimate ≈ v2 + GIN lexical lookup (the inline equivalent **without** the GIN index took 940 ms live, an upper bound) |
| Chip candidates (precompute only) | `topic_candidates` live: 2.7 s | inline equivalent live: 284 ms warm, 5.3 s cold |
| Widget read (§7.4: toggle chip/jurisdiction, p95 ≤ 300 ms) | cache read | unchanged: still a cache read |

New typed interest p95 ≤ 800 ms (§7.4) holds: candidate SQL adds ~0–50 ms over v2; the Voyage call and the cold-cache variance noted in Phase 3 dominate.

## 7. Limitations

- Single judge; 27 real-vector queries (22 judged with relevant items). Parameters were picked on the same queries they're reported on (grid search, `--sweep`); they sit in flat regions, but expect some optimism.
- Proxy and paraphrase vectors are not the production query vectors.
- Importance is the 2026-11-22 live snapshot (the live precompute hasn't run since); engagement is tiny.
- Chip results include the 031 merge in both arms; mis-tagged items with high contrast still show (Public Safety: self-checkout staffing, workplace deaths) — a tagging problem (summarizer), not retrieval.

## 7a. Reproduce

```bash
npm run db:reset && npm run db:seed           # local stack with the live slice
npm run eval:recs                              # tables below (v2 + all variants)
npm run eval:recs -- --pool                    # unjudged items in any method's top 10
npm run eval:recs -- --sweep [--sweep-part chip]   # parameter grid
npm run eval:recs -- --parity                  # 030 functions vs harness SQL (BEGIN … ROLLBACK)
DATABASE_URL=<read-only live URL> npm run eval:recs   # same SQL; SELECTs only
```

## 8. Proposed Done-log entry (recommendations plan §14)

> **Retrieval v3 (sprint 2026-12, C1/C2).** Shipped: offline eval harness (`scripts/eval/recs/`, 67 queries, 715 judgments, brief rubric), migration `030` (search_tsv + GIN; `interest_candidates`, `topic_contrast_candidates`, `near_duplicate_pairs`; ranking_config v3 active, v2 kept), `031` (topic list: 6 merges, 9 renames, 4 new incl. hidden "Street Names & Honors"), `score.ts` `topicRelevance` (v2 path unchanged), precompute/interests wired to v3. Real-vector eval: nDCG@10 0.459 → 0.838, junk in visible top 5 70 → 21, no-match 3/5 → 4/5. **Decisions:** Q4 resolved (adaptive floor 0.48 / best − 0.12; 0.35 inside a place); chips use topic contrast against a tag-centroid prototype; tagged items below contrast 0.02 are dropped as mis-tagged; near-duplicates (≥ 0.95) leave the visible slots of every scored widget except politicians. **Left open:** boilerplate-free embedding text (needs a shadow re-embed), Queens-style place widgets with no on-topic items, tagging quality (summarizer prompt), single-judge qrels.

---

## 9. Full tables (generated by `npm run eval:recs -- --md`)

### Summary — real query vectors (27 queries)

| Method | nDCG@10 | P@5 | Junk in visible top 5 | Junk rate | No-match correct | Near-dup widgets | Unjudged in top 10 |
|---|---|---|---|---|---|---|---|
| v2 baseline (fixed floor 0.30) | 0.459 | 0.445 | 70 | 59% | 60% | 26% | 0 |
| + adaptive floor (typed) | 0.635 | 0.673 | 39 | 35% | 80% | 22% | 0 |
| + lexical (hybrid, typed) | 0.653 | 0.682 | 38 | 34% | 80% | 26% | 0 |
| + topic contrast (chips) | 0.835 | 0.836 | 21 | 19% | 80% | 30% | 0 |
| v3 = all + near-dup suppression | 0.838 | 0.836 | 21 | 19% | 80% | 4% | 0 |

### Summary — proxy vectors (indicative) (14 queries)

| Method | nDCG@10 | P@5 | Junk in visible top 5 | Junk rate | No-match correct | Near-dup widgets | Unjudged in top 10 |
|---|---|---|---|---|---|---|---|
| v2 baseline (fixed floor 0.30) | 0.211 | 0.143 | 60 | 86% | — | 43% | 0 |
| + adaptive floor (typed) | 0.704 | 0.700 | 14 | 22% | — | 0% | 0 |
| + lexical (hybrid, typed) | 0.730 | 0.714 | 13 | 21% | — | 0% | 0 |
| + topic contrast (chips) | 0.725 | 0.714 | 11 | 18% | — | 0% | 0 |
| v3 = all + near-dup suppression | 0.725 | 0.714 | 11 | 18% | — | 0% | 0 |

### Summary — all queries (41 queries)

| Method | nDCG@10 | P@5 | Junk in visible top 5 | Junk rate | No-match correct | Near-dup widgets | Unjudged in top 10 |
|---|---|---|---|---|---|---|---|
| v2 baseline (fixed floor 0.30) | 0.363 | 0.328 | 130 | 69% | 60% | 32% | 0 |
| + adaptive floor (typed) | 0.662 | 0.683 | 53 | 30% | 80% | 15% | 0 |
| + lexical (hybrid, typed) | 0.683 | 0.694 | 51 | 29% | 80% | 17% | 0 |
| + topic contrast (chips) | 0.792 | 0.789 | 32 | 18% | 80% | 20% | 0 |
| v3 = all + near-dup suppression | 0.794 | 0.789 | 32 | 18% | 80% | 2% | 0 |

### Per query (nDCG@10 / junk in visible top 5)

| Query | Vector | Place | v2 | floor | hybrid | proto | v3 | Δ nDCG v3−v2 |
|---|---|---|---|---|---|---|---|---|
| B01 Housing | topic |  | 0.146 / 3 | 0.146 / 3 | 0.146 / 3 | 0.642 / 0 | 0.642 / 0 | +0.496 |
| B02 rent stabilization | paraphrase |  | 0.943 / 0 | 0.943 / 0 | 0.863 / 1 | 0.863 / 1 | 0.863 / 1 | -0.080 |
| B05 Harlem affordable housing | paraphrase | area:MN:harlem | 1.000 / 0 | 1.000 / 0 | 1.000 / 0 | 1.000 / 0 | 1.000 / 0 | +0.000 |
| B06 Transportation | topic |  | 0.793 / 0 | 0.793 / 0 | 0.793 / 0 | 0.891 / 0 | 0.877 / 0 | +0.084 |
| B07 bus lanes | proxy |  | 0.000 / 5 | 0.593 / 3 | 0.691 / 3 | 0.691 / 3 | 0.691 / 3 | +0.691 |
| B08 Park Slope bike lanes ∅ | phrase | neighborhood:BK0602 | — / 0 | — / 0 | — / 0 | — / 0 | — / 0 | — |
| B09 e-bike batteries | phrase |  | 0.599 / 2 | 1.000 / 0 | 1.000 / 0 | 1.000 / 0 | 1.000 / 0 | +0.401 |
| B10 congestion pricing | phrase |  | 0.175 / 5 | 0.508 / 3 | 0.508 / 3 | 0.508 / 3 | 0.571 / 3 | +0.396 |
| B11 Staten Island ferry | phrase | borough:SI | 0.604 / 4 | 0.826 / 4 | 0.826 / 4 | 0.826 / 4 | 0.826 / 4 | +0.222 |
| B12 parking placards | proxy |  | 0.000 / 5 | 0.358 / 4 | 0.358 / 4 | 0.358 / 4 | 0.358 / 4 | +0.358 |
| B13 Public Safety | topic |  | 0.000 / 5 | 0.000 / 5 | 0.000 / 5 | 0.595 / 3 | 0.595 / 3 | +0.595 |
| B17 gun violence | proxy |  | 0.191 / 5 | 0.710 / 0 | 0.877 / 0 | 0.877 / 0 | 0.877 / 0 | +0.685 |
| B18 rats | phrase |  | 0.661 / 1 | 0.867 / 0 | 0.894 / 0 | 0.894 / 0 | 0.894 / 0 | +0.232 |
| B19 composting | proxy |  | 0.180 / 5 | 1.000 / 0 | 0.907 / 0 | 0.907 / 0 | 0.907 / 0 | +0.728 |
| B20 Education | topic |  | 0.420 / 1 | 0.420 / 1 | 0.420 / 1 | 0.805 / 0 | 0.816 / 0 | +0.396 |
| B24 mental health crisis response | proxy |  | 0.107 / 4 | 0.724 / 0 | 0.717 / 0 | 0.717 / 0 | 0.717 / 0 | +0.610 |
| B26 Immigration | topic |  | 0.000 / 5 | 0.000 / 5 | 0.000 / 5 | 0.968 / 0 | 0.968 / 0 | +0.968 |
| B27 sanctuary city | proxy |  | 0.141 / 4 | 0.846 / 0 | 0.846 / 0 | 0.846 / 0 | 0.846 / 0 | +0.705 |
| B28 migrant shelters | proxy |  | 0.186 / 3 | 0.317 / 3 | 0.317 / 3 | 0.317 / 3 | 0.317 / 3 | +0.131 |
| B31 illegal smoke shops | proxy |  | 0.073 / 5 | 0.907 / 0 | 0.907 / 0 | 0.907 / 0 | 0.907 / 0 | +0.833 |
| B33 flooding | proxy |  | 0.565 / 3 | 1.000 / 0 | 1.000 / 0 | 1.000 / 0 | 1.000 / 0 | +0.435 |
| B35 dog runs | paraphrase |  | 0.428 / 4 | 0.914 / 1 | 0.990 / 0 | 0.990 / 0 | 0.990 / 0 | +0.562 |
| B36 street trees | phrase |  | 0.780 / 1 | 0.956 / 0 | 0.958 / 0 | 0.958 / 0 | 0.958 / 0 | +0.178 |
| B39 Budget & Taxes | topic |  | 0.091 / 3 | 0.091 / 3 | 0.091 / 3 | 0.756 / 1 | 0.756 / 1 | +0.665 |
| B43 facial recognition | proxy |  | 0.354 / 5 | 0.807 / 0 | 0.969 / 0 | 0.969 / 0 | 0.969 / 0 | +0.615 |
| B44 AI hiring tools | proxy |  | 0.415 / 4 | 0.458 / 0 | 0.458 / 0 | 0.458 / 0 | 0.458 / 0 | +0.043 |
| B45 Animals | proxy |  | 0.545 / 2 | 0.545 / 2 | 0.545 / 2 | 0.469 / 0 | 0.469 / 0 | -0.076 |
| B46 carriage horses | proxy |  | 0.177 / 5 | 1.000 / 0 | 1.000 / 0 | 1.000 / 0 | 1.000 / 0 | +0.823 |
| B48 noise complaints | proxy |  | 0.024 / 5 | 0.587 / 2 | 0.631 / 1 | 0.631 / 1 | 0.631 / 1 | +0.606 |
| B49 Seniors | topic |  | 0.220 / 4 | 0.220 / 4 | 0.220 / 4 | 1.000 / 0 | 1.000 / 0 | +0.780 |
| B50 high speed rail ∅ | phrase |  | — / 5 | — / 0 | — / 0 | — / 0 | — / 0 | — |
| X01 bike lanes | phrase |  | 0.466 / 0 | 0.826 / 0 | 0.877 / 0 | 0.877 / 0 | 0.877 / 0 | +0.411 |
| X02 parking | phrase |  | 0.223 / 5 | 0.516 / 2 | 0.781 / 1 | 0.781 / 1 | 0.781 / 1 | +0.559 |
| X03 subway improvements | phrase |  | 0.444 / 3 | 0.564 / 2 | 0.633 / 2 | 0.633 / 2 | 0.633 / 2 | +0.188 |
| X04 trash containerization | phrase |  | 0.649 / 2 | 0.947 / 0 | 0.947 / 0 | 0.947 / 0 | 0.947 / 0 | +0.297 |
| X05 ferry service hoboken | phrase |  | 0.273 / 5 | 0.649 / 0 | 0.649 / 0 | 0.649 / 0 | 0.649 / 0 | +0.376 |
| X06 brooklyn bike lanes | phrase | borough:BK | 0.674 / 2 | 0.794 / 1 | 0.794 / 1 | 0.794 / 1 | 0.794 / 1 | +0.120 |
| X07 rent control in brooklyn | phrase | borough:BK | 0.501 / 4 | 1.000 / 0 | 0.986 / 0 | 0.986 / 0 | 0.992 / 0 | +0.491 |
| X08 noise near gowanus canal ∅ | phrase | neighborhood:BK0601 | — / 1 | — / 0 | — / 0 | — / 0 | — / 0 | — |
| X09 dog parks in queens ∅ | phrase | borough:QN | — / 5 | — / 5 | — / 5 | — / 5 | — / 5 | — |
| X10 housing legislation in california ∅ | phrase | state:CA | — / 0 | — / 0 | — / 0 | — / 0 | — / 0 | — |
