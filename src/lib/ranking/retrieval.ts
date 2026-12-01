import type { RetrievalParams } from './config'

// Retrieval parameters of ranking_config v3 (migration 030), chosen with the offline
// eval in docs/engineering/recs-eval-2026-12.md. The migration stores the same JSON;
// a unit test keeps the two identical. Tune live values through ranking_config, not here.
export const RETRIEVAL_V3: RetrievalParams & { chip: NonNullable<RetrievalParams['chip']> } = {
  interest: {
    abs_floor: 0.48,
    place_abs_floor: 0.35,
    relative_margin: 0.12,
    lexical_floor: 0.35,
    lexical_min_coverage: 0.75,
    relevance_floor: 0.4,
    relevance_ceiling: 0.6,
    lexical_title_boost: 0.25,
    lexical_summary_boost: 0.15,
  },
  chip: {
    prototype_weight: 0.5,
    tagged_min_contrast: 0.02,
    untagged_min_contrast: 0.06,
    untagged_relative_margin: 0.03,
    cold_start_relative_margin: 0.05,
    relevance_floor: 0.0,
    relevance_ceiling: 0.08,
    tagged_bonus: 0.25,
  },
  dedup_similarity: 0.95,
}

// Words that say "this is about laws" rather than what the law is about. Dropped from the
// lexical part of a typed phrase only ("housing legislation" → "housing"); the vector is
// unchanged. Without this, "legislation" matches every "calling on the Legislature…" item.
export const LEXICAL_STOPWORDS = new Set([
  'legislation', 'legislations', 'law', 'laws', 'bill', 'bills', 'act', 'acts', 'resolution', 'resolutions',
  'nyc', 'city', 'council', 'new', 'york', 'policy', 'policies', 'issue', 'issues', 'local', 'rule', 'rules',
])

// The lexical text for a typed phrase's topic (normalized), or null when nothing specific is left
// ("local law 97" would leave only a number, which matches anything numbered 97).
export function lexicalText(topicText: string): string | null {
  const kept = topicText.toLowerCase().split(/\s+/).filter((w) => w && !LEXICAL_STOPWORDS.has(w))
  if (!kept.some((w) => /[a-z]{2,}/.test(w))) return null
  return kept.join(' ')
}
