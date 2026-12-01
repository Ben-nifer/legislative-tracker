import type { SupabaseClient } from '@supabase/supabase-js'

// The active ranking_config row (recommendations-planv1.2.md §3.4), in the v2
// shape seeded by migration 023. Weights are tunable without a deploy (§8).
// v3 (migration 030) adds params.retrieval; without it ranking behaves exactly as v2.

// How topic-widget candidates qualify and how relevant they are (v3, docs/engineering/recs-eval-2026-12.md).
// Similarities: typed phrases are query embeddings (on-topic ≈ 0.55–0.65); chips are
// compared with a topic prototype (document-to-document, so everything scores ≥ 0.5).
export interface RetrievalParams {
  interest: {
    abs_floor: number // a vector-only candidate needs at least this similarity…
    place_abs_floor?: number // …or this, when the widget is filtered to a place
    relative_margin: number // …and must be within this margin of the widget's best match
    lexical_floor: number // a candidate whose text contains the phrase's words needs only this
    lexical_min_coverage: number // share of the phrase's words that must appear (title + summary)
    relevance_floor: number // similarity mapped to relevance 0…
    relevance_ceiling: number // …and 1
    lexical_title_boost: number // added to relevance when the title has the phrase's words
    lexical_summary_boost: number // added when only the summary has them
  }
  // Chips: relevance from the topic *contrast* = similarity to the topic prototype minus
  // the item's mean similarity to all prototypes (penalizes generic items that are close
  // to every topic). Absent → chips rank as in v2.
  chip?: {
    prototype_weight: number // prototype = l2((1-w)·description vector + w·centroid of tagged items)
    tagged_min_contrast: number // a tagged item below this is treated as mis-tagged and left out
    untagged_min_contrast: number // an untagged item needs at least this contrast…
    untagged_relative_margin: number // …and to be within this margin of the best untagged item
    cold_start_relative_margin?: number // the margin for a topic with no tagged items yet (a new topic)
    relevance_floor: number // contrast mapped to relevance 0…
    relevance_ceiling: number // …and 1
    tagged_bonus: number // added to a tagged item's relevance
  }
  dedup_similarity: number // two visible items this similar: the lower one drops below the fold
}

export interface RankingConfig {
  version: number
  weights: {
    importance: { stage: number; cosponsors: number; hearings: number; engagement: number }
    widgets: {
      jurisdiction: { importance: number; recency: number }
      topic: { relevance: number; recency: number; importance: number }
      politician: { importance: number; recency: number; cosponsor_multiplier: number }
    }
  }
  params: {
    similarity_floor: number
    similarity_ceiling: number
    recency_half_days: number
    upcoming_full_days: number
    upcoming_zero_days: number
    sponsor_cap: number
    topic_candidate_count: number
    neighborhood_min_items: number
    hearings_full_at: number
    engagement: {
      window_days: number
      action_weights: { stance: number; comment: number; save: number; view: number }
      new_account_days: number
      new_account_multiplier: number
      guest_view_multiplier: number
      prior_weight: number
    }
    trending: { window_days: number; gravity: number; offset_hours: number }
    politician_weights: { bills_introduced_30d: number; upcoming_events_14d: number; recent_actions_30d: number }
    retrieval?: RetrievalParams
  }
}

let cached: { at: number; config: RankingConfig } | null = null

// maxAgeMs > 0 serves a recently read config (request paths); the precompute always reads fresh
export async function loadRankingConfig(supabase: SupabaseClient, maxAgeMs = 0): Promise<RankingConfig> {
  if (maxAgeMs > 0 && cached && Date.now() - cached.at < maxAgeMs) return cached.config
  const { data, error } = await supabase
    .from('ranking_config')
    .select('version, weights, params')
    .eq('active', true)
    .single()
  if (error || !data) throw new Error(`No active ranking_config: ${error?.message ?? 'missing'}`)
  if (!data.weights?.widgets || !data.params?.engagement) {
    throw new Error(`ranking_config v${data.version} isn't in the v2 shape (migration 023)`)
  }
  cached = { at: Date.now(), config: data as RankingConfig }
  return cached.config
}
