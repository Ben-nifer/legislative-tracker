// Offline ranking metrics for the recommendation eval (docs/engineering/recs-eval-2026-12.md).
// Grades follow the Government Expert rubric (brief §5.1): 2 directly about, 1 related, 0 not.
// Unjudged items count as 0 and are reported, so missing judgments are visible.

export type Grades = Record<string, number> // itemId → 0 | 1 | 2

export const VISIBLE = 5

export interface QueryMetrics {
  ndcg10: number | null // null when the query has no relevant judged item (∅ queries)
  p5: number | null
  junk5: number // grade-0 (or unjudged) items among the visible top 5
  visible: number // items shown in the visible slots (≤ 5)
  unjudged10: number
  dupPairs5: number // pairs in the visible top 5 at or above the near-duplicate similarity
}

const gain = (g: number) => 2 ** g - 1

export function dcg(grades: number[], k: number): number {
  return grades.slice(0, k).reduce((sum, g, i) => sum + gain(g) / Math.log2(i + 2), 0)
}

// nDCG@k against the ideal ordering of every judged grade for the query
export function ndcgAt(ranked: string[], judged: Grades, k = 10): number | null {
  const ideal = Object.values(judged).sort((a, b) => b - a)
  const idcg = dcg(ideal, k)
  if (idcg === 0) return null
  return dcg(ranked.map((id) => judged[id] ?? 0), k) / idcg
}

// Share of the 5 visible slots holding a relevant (grade ≥ 1) item; empty slots count as misses
export function precisionAt(ranked: string[], judged: Grades, k = VISIBLE): number {
  return ranked.slice(0, k).filter((id) => (judged[id] ?? 0) >= 1).length / k
}

export function junkAt(ranked: string[], judged: Grades, k = VISIBLE): number {
  return ranked.slice(0, k).filter((id) => (judged[id] ?? 0) === 0).length
}

export function queryMetrics(
  ranked: string[],
  judged: Grades,
  isDup: (a: string, b: string) => boolean = () => false
): QueryMetrics {
  const top5 = ranked.slice(0, VISIBLE)
  let dupPairs5 = 0
  for (let i = 0; i < top5.length; i++) for (let j = i + 1; j < top5.length; j++) if (isDup(top5[i], top5[j])) dupPairs5++
  const ndcg10 = ndcgAt(ranked, judged)
  return {
    ndcg10,
    p5: ndcg10 === null ? null : precisionAt(ranked, judged),
    junk5: junkAt(ranked, judged),
    visible: top5.length,
    unjudged10: ranked.slice(0, 10).filter((id) => !(id in judged)).length,
    dupPairs5,
  }
}

export interface Summary {
  queries: number
  ndcg10: number // mean over queries with a relevant judged item
  p5: number
  junk5: number // total junk items in visible top 5, all queries
  junkRate5: number // junk / visible slots shown
  noMatchCorrect: number | null // ∅ queries whose visible widget shows ≤ 1 junk item, as a share
  dupRate5: number // share of widgets with ≥ 1 near-duplicate pair in the visible top 5
  unjudged10: number
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)

export function summarize(rows: { m: QueryMetrics; noMatch: boolean }[]): Summary {
  const scored = rows.filter((r) => r.m.ndcg10 !== null)
  const noMatch = rows.filter((r) => r.noMatch)
  const visible = rows.reduce((s, r) => s + r.m.visible, 0)
  const junk = rows.reduce((s, r) => s + r.m.junk5, 0)
  return {
    queries: rows.length,
    ndcg10: mean(scored.map((r) => r.m.ndcg10!)),
    p5: mean(scored.map((r) => r.m.p5!)),
    junk5: junk,
    junkRate5: visible ? junk / visible : 0,
    noMatchCorrect: noMatch.length ? noMatch.filter((r) => r.m.junk5 <= 1).length / noMatch.length : null,
    dupRate5: rows.length ? rows.filter((r) => r.m.dupPairs5 > 0).length / rows.length : 0,
    unjudged10: rows.reduce((s, r) => s + r.m.unjudged10, 0),
  }
}
