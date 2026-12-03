-- ============================================================
-- 030 — Retrieval v3 for topic widgets (recommendations-planv1.2.md §5.3, §6.4; sprint C2)
-- Measured in docs/engineering/recs-eval-2026-12.md. Additive and re-runnable:
--   1. content_items.search_tsv (generated, english stemming; title weight A, summary B) + GIN
--   2. interest_candidates(): typed-interest candidates = nearest by vector ∪ lexical matches,
--      with the share of the phrase's words found in title / title+summary (hybrid retrieval)
--   3. topic_contrast_candidates(): chip candidates scored by topic contrast against a
--      prototype (topic description vector blended with the centroid of its tagged items)
--   4. near_duplicate_pairs(): visible-slot near-duplicate suppression
--   5. item_stage_meta(): the metadata card labels need (chambers passed, at the
--      executive, dead reason, sent to the states, constitutional amendment)
--   6. ranking_config v3 (active; v2 kept for rollback)
-- Scoring stays in src/lib/ranking/score.ts (topicRelevance). Party and stance are never read.
-- Rollback: `update ranking_config set active = (note like 'v2 %')` — v2 never calls these
-- functions; they and the column can stay.
-- ============================================================

-- ============================================================
-- 1. FULL-TEXT COLUMN
-- ============================================================

alter table content_items add column if not exists search_tsv tsvector
  generated always as (
    setweight(to_tsvector('english'::regconfig, coalesce(title, '')), 'A') ||
    setweight(to_tsvector('english'::regconfig, coalesce(summary, '')), 'B')
  ) stored;

create index if not exists content_items_search_tsv_idx on content_items using gin (search_tsv);

-- ============================================================
-- STAGE METADATA FOR CARD LABELS (src/lib/feed/display.ts, Government Expert review B2/B3)
-- Only the keys the labels read; null when an item has none (every NYC item), so
-- widget_cache items stay small.
-- ============================================================

create or replace function stage_meta_of(p_metadata jsonb)
returns jsonb
language sql
immutable
as $$
  select nullif(jsonb_strip_nulls(jsonb_build_object(
    'chambers_passed', case when jsonb_array_length(coalesce(p_metadata->'chambers_passed', '[]'::jsonb)) > 0
                            then p_metadata->'chambers_passed' end,
    'at_executive', case when p_metadata->'at_executive' = 'true'::jsonb then p_metadata->'at_executive' end,
    'dead_reason', p_metadata->'dead_reason',
    'sent_to_states', case when p_metadata->'sent_to_states' = 'true'::jsonb then p_metadata->'sent_to_states' end,
    'constitutional_amendment', case when p_metadata->'constitutional_amendment' = 'true'::jsonb then p_metadata->'constitutional_amendment' end
  )), '{}'::jsonb);
$$;

-- Live items that carry any of those keys (the precompute attaches them to every widget item)
create or replace function item_stage_meta()
returns table (id uuid, stage_meta jsonb)
language sql
stable
set search_path = public
as $$
  select ci.id, stage_meta_of(ci.metadata)
  from content_items ci
  where not ci.is_dead and stage_meta_of(ci.metadata) is not null;
$$;

-- ============================================================
-- 2. TYPED INTERESTS: vector ∪ lexical candidates
-- p_lexical_text: the phrase's topic text minus "law/bill/legislation…" words (TS does
-- the cleanup; null = no lexical part). Lexemes come from Postgres' english stemmer, so
-- "rats" matches "rat", "batteries" matches "battery".
-- lexical_title / lexical_all = share of the phrase's lexemes in the title / anywhere.
-- Lexical candidates need at least p_lexical_min_coverage; the gate itself is in TS.
-- ============================================================

-- Return type changed during the sprint (stage_meta added); drop so this stays re-runnable
drop function if exists interest_candidates(text, text, integer, double precision, text[], text, text, text, double precision);

create or replace function interest_candidates(
  p_phrase text,
  p_model text,
  p_count integer,
  p_min_similarity double precision,
  p_levels text[] default null,
  p_place_type text default null,
  p_place_id text default null,
  p_lexical_text text default null,
  p_lexical_min_coverage double precision default 0.5
)
returns table (
  id uuid, item_type text, title text, jurisdiction_level text, stage text,
  url text, legislation_id uuid, last_activity_at timestamptz, next_event_at timestamptz,
  similarity double precision, lexical_title double precision, lexical_all double precision,
  stage_meta jsonb
)
language plpgsql
volatile  -- set_config below
set search_path = public, extensions
as $$
declare
  query_embedding extensions.vector;
  place_keys text[];
  levels text[] := p_levels;
  lexemes text[];
  any_query tsquery;
  vector_ids uuid[];
begin
  select ip.embedding into query_embedding
  from interest_phrases ip
  where ip.normalized_phrase = p_phrase and ip.model = p_model;

  if query_embedding is null then
    return;
  end if;

  if p_place_type = 'federal' then
    levels := array['federal'];
  elsif p_place_type is not null then
    place_keys := expand_place(p_place_type, p_place_id);
  end if;

  if p_lexical_text is not null then
    select array_agg(distinct lexeme) into lexemes from unnest(to_tsvector('english', p_lexical_text));
    if cardinality(lexemes) > 0 then
      select string_agg(quote_literal(l), ' | ')::tsquery into any_query from unnest(lexemes) l;
    end if;
  end if;

  -- Vector part: the place's items exactly (as 024), or HNSW citywide
  if place_keys is not null then
    select array_agg(s.content_item_id) into vector_ids from (
      select ce.content_item_id
      from content_embeddings ce
      join content_items ci on ci.id = ce.content_item_id
      where ce.model = p_model
        and not ci.is_dead
        and (levels is null or ci.jurisdiction_level = any(levels))
        and ce.content_item_id in (
          select cip.content_item_id from content_item_places cip
          join unnest(place_keys) k on cip.place_type = split_part(k, ':', 1) and cip.place_id = substr(k, strpos(k, ':') + 1))
        and 1 - (ce.embedding <=> query_embedding) >= p_min_similarity
      order by ce.embedding <=> query_embedding
      limit p_count
    ) s;
  else
    perform set_config('hnsw.iterative_scan', 'relaxed_order', true);
    perform set_config('hnsw.ef_search', '100', true);
    execute format($q$
      select array_agg(id) from (
        select ce.content_item_id id, ce.embedding <=> $1 dist
        from content_embeddings ce
        join content_items ci on ci.id = ce.content_item_id
        where ce.model = %L and not ci.is_dead
          and ($2::text[] is null or ci.jurisdiction_level = any($2))
        order by ce.embedding <=> $1
        limit $3
      ) nearest where 1 - dist >= $4
    $q$, p_model)
    into vector_ids
    using query_embedding, levels, p_count, p_min_similarity;
  end if;

  return query
    with lexical as materialized (
      select ci.id,
             (select count(*) from unnest(lexemes) l where ci.search_tsv @@ (quote_literal(l) || ':A')::tsquery)::double precision / cardinality(lexemes) as t_cov,
             (select count(*) from unnest(lexemes) l where ci.search_tsv @@ quote_literal(l)::tsquery)::double precision / cardinality(lexemes) as a_cov
      from content_items ci
      where any_query is not null
        and ci.search_tsv @@ any_query
        and not ci.is_dead
        and (levels is null or ci.jurisdiction_level = any(levels))
        and (place_keys is null or exists (
              select 1 from content_item_places cip
              where cip.content_item_id = ci.id and cip.place_type || ':' || cip.place_id = any(place_keys)))
    ),
    ids as (
      select unnest(coalesce(vector_ids, '{}')) as id
      union
      select l.id from lexical l where l.a_cov >= p_lexical_min_coverage
    )
    select ci.id, ci.item_type, ci.title, ci.jurisdiction_level, ci.stage, ci.url, ci.legislation_id,
           ci.last_activity_at, ci.next_event_at,
           1 - (ce.embedding <=> query_embedding),
           coalesce(l.t_cov, 0), coalesce(l.a_cov, 0),
           stage_meta_of(ci.metadata)
    from ids
    join content_items ci on ci.id = ids.id and not ci.is_dead
    join content_embeddings ce on ce.content_item_id = ci.id and ce.model = p_model
    left join lexical l on l.id = ci.id
    order by 1 - (ce.embedding <=> query_embedding) desc;
end;
$$;

-- ============================================================
-- 3. TOPIC CHIPS: contrast against a prototype
-- prototype(t) = l2((1 - w)·description vector + w·centroid of t's tagged items)
-- contrast(item, t) = item · (prototype(t) − mean of every topic's prototype)
--                   = similarity to t − mean similarity to all topics
-- so items that sit close to every topic (short generic hearing titles) stop
-- qualifying everywhere. Returns t's tagged items ∪ the p_count highest-contrast items.
-- ============================================================

create or replace function topic_contrast_candidates(p_topic_id uuid, p_model text, p_count integer, p_proto_weight double precision)
returns table (id uuid, similarity double precision, contrast double precision, tagged boolean)
language sql
stable
set search_path = public, extensions
as $$
  with centroids as (
    select cit.topic_id, l2_normalize(avg(ce.embedding)) as c
    from content_item_topics cit
    join content_embeddings ce on ce.content_item_id = cit.content_item_id and ce.model = p_model
    group by cit.topic_id
  ),
  protos as (
    select te.topic_id,
           case when c.c is null then te.embedding
                else l2_normalize((select array_agg(a * (1 - p_proto_weight) + b * p_proto_weight order by i)
                                   from unnest(te.embedding::real[], c.c::real[]) with ordinality u(a, b, i))::extensions.vector)
           end as p
    from topic_embeddings te
    left join centroids c on c.topic_id = te.topic_id
    where te.model = p_model
  ),
  target as (
    select p.p, p.p - (select avg(p) from protos) as q
    from protos p where p.topic_id = p_topic_id
  ),
  scored as materialized (
    select ce.content_item_id as id, 1 - (ce.embedding <=> t.p) as similarity, -(ce.embedding <#> t.q) as contrast
    from content_embeddings ce
    join content_items ci on ci.id = ce.content_item_id and not ci.is_dead, target t
    where ce.model = p_model
  ),
  tagged as (
    select distinct cit.content_item_id as id
    from content_item_topics cit
    join content_items ci on ci.id = cit.content_item_id and not ci.is_dead
    where cit.topic_id = p_topic_id
  ),
  top_contrast as (select s.id from scored s order by s.contrast desc limit p_count)
  select s.id, s.similarity, s.contrast, s.id in (select id from tagged)
  from scored s
  where s.id in (select id from tagged) or s.id in (select id from top_contrast)
  union all
  -- tagged items with no vector yet keep their place (relevance 1, as in v2)
  select tg.id, null, null, true
  from tagged tg
  where not exists (select 1 from scored s where s.id = tg.id);
$$;

-- ============================================================
-- 4. NEAR-DUPLICATES among a widget's top items (companion bills, templated resolutions)
-- ============================================================

create or replace function near_duplicate_pairs(p_ids uuid[], p_model text, p_min_similarity double precision)
returns table (a uuid, b uuid, similarity double precision)
language sql
stable
set search_path = public, extensions
as $$
  with x as (
    select content_item_id as id, embedding as e
    from content_embeddings
    where model = p_model and content_item_id = any(p_ids)
  )
  select x1.id, x2.id, 1 - (x1.e <=> x2.e)
  from x x1 join x x2 on x1.id < x2.id
  where 1 - (x1.e <=> x2.e) >= p_min_similarity;
$$;

-- ============================================================
-- 6. RANKING_CONFIG v3: v2 weights (D24, D25 unchanged) + params.retrieval.
-- Keep in sync with RETRIEVAL_V3 in src/lib/ranking/retrieval.ts (a unit test checks).
-- ============================================================

do $$
begin
  if not exists (select 1 from ranking_config where note like 'v3 %') then
    update ranking_config set active = false where active;
    insert into ranking_config (weights, params, active, note)
    select v2.weights,
           v2.params || jsonb_build_object('retrieval', '{
             "interest": {"abs_floor": 0.48, "place_abs_floor": 0.35, "relative_margin": 0.12,
                          "lexical_floor": 0.35, "lexical_min_coverage": 0.75,
                          "relevance_floor": 0.4, "relevance_ceiling": 0.6,
                          "lexical_title_boost": 0.25, "lexical_summary_boost": 0.15},
             "chip": {"prototype_weight": 0.5, "tagged_min_contrast": 0.02,
                      "untagged_min_contrast": 0.06, "untagged_relative_margin": 0.03,
                      "cold_start_relative_margin": 0.05,
                      "relevance_floor": 0.0, "relevance_ceiling": 0.08, "tagged_bonus": 0.25},
             "dedup_similarity": 0.95
           }'::jsonb),
           true,
           'v3 retrieval: adaptive floor, hybrid lexical, topic contrast, near-dup suppression (sprint 2026-12 C2)'
    from ranking_config v2
    where v2.note like 'v2 %'
    order by v2.version
    limit 1;
  end if;
end $$;

-- ============================================================
-- PERMISSIONS: service role only (like 022–025)
-- ============================================================

revoke all on function interest_candidates(text, text, integer, double precision, text[], text, text, text, double precision) from public, anon, authenticated;
grant execute on function interest_candidates(text, text, integer, double precision, text[], text, text, text, double precision) to service_role;

revoke all on function topic_contrast_candidates(uuid, text, integer, double precision) from public, anon, authenticated;
grant execute on function topic_contrast_candidates(uuid, text, integer, double precision) to service_role;

revoke all on function item_stage_meta() from public, anon, authenticated;
grant execute on function item_stage_meta() to service_role;

revoke all on function near_duplicate_pairs(uuid[], text, double precision) from public, anon, authenticated;
grant execute on function near_duplicate_pairs(uuid[], text, double precision) to service_role;
