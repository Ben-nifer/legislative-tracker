-- ============================================================
-- 032: store embeddings at half precision (halfvec)
--
-- Why: on the free plan's 500 MB database, full-precision vectors cost about
-- 15 KB per item (≈6 KB stored vector + ≈9 KB HNSW index entry, which takes a
-- whole 8 KB page at 1,024 floats). Embedding the ~15,400 state + federal items
-- (sprint 2026-12 A2/A3) would take the database from ~300 MB to ~540 MB, and
-- over the limit Supabase makes it read-only. halfvec(1024) is 2 KB per vector
-- and fits ~3 HNSW entries per page, so every item fits with room to spare.
--
-- Quality: voyage-3.5 vectors are unit-length; 16-bit floats keep ~3 decimal
-- digits, far finer than the gaps the ranking floors work with (checked with
-- npm run eval:recs before and after). Existing vectors convert in place; no
-- re-embedding.
--
-- App code is unchanged: vectors go in and come out as the same '[…]' text.
-- main's code never reads these tables, so this is safe for production too.
-- ============================================================

-- The HNSW index is tied to the column's operator class: drop, convert, rebuild
drop index if exists content_embeddings_voyage_hnsw_idx;

alter table content_embeddings
  alter column embedding type extensions.halfvec(1024) using embedding::extensions.halfvec(1024);
alter table topic_embeddings
  alter column embedding type extensions.halfvec(1024) using embedding::extensions.halfvec(1024);
alter table interest_phrases
  alter column embedding type extensions.halfvec(1024) using embedding::extensions.halfvec(1024);

-- HNSW on the active model's rows. Recreate if the model changes.
create index content_embeddings_voyage_hnsw_idx
  on content_embeddings using hnsw (embedding extensions.halfvec_cosine_ops)
  where model = 'voyage-3.5';

-- ------------------------------------------------------------
-- Functions that hold a vector in a variable or cast to one: same bodies as
-- their latest definitions (022–030), with extensions.vector → extensions.halfvec
-- so both sides of <=> / <#> are halfvec and the index above applies.
-- Functions that only compare columns (near_duplicate_pairs,
-- match_phrase_topics, content_items_to_embed) need no change.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.complete_interest_parse(p_phrase text, p_model text, p_topic_text text, p_place_type text, p_place_id text, p_parse_method text, p_parse_raw jsonb, p_embedding text DEFAULT NULL::text, p_copy_from text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v extensions.halfvec;
begin
  if p_embedding is not null then
    v := p_embedding::extensions.halfvec;
  elsif p_copy_from is not null then
    select embedding into v from interest_phrases
    where normalized_phrase = p_copy_from and model = p_model;
  end if;

  update interest_phrases set
    topic_text    = p_topic_text,
    place_type    = p_place_type,
    place_id      = p_place_id,
    parse_method  = p_parse_method,
    parse_pending = false,
    parse_raw     = p_parse_raw,
    embedding     = coalesce(v, embedding)
  where normalized_phrase = p_phrase and model = p_model;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.interest_candidates(p_phrase text, p_model text, p_count integer, p_min_similarity double precision, p_levels text[] DEFAULT NULL::text[], p_place_type text DEFAULT NULL::text, p_place_id text DEFAULT NULL::text, p_lexical_text text DEFAULT NULL::text, p_lexical_min_coverage double precision DEFAULT 0.5)
 RETURNS TABLE(id uuid, item_type text, title text, jurisdiction_level text, stage text, url text, legislation_id uuid, last_activity_at timestamp with time zone, next_event_at timestamp with time zone, similarity double precision, lexical_title double precision, lexical_all double precision, stage_meta jsonb)
 LANGUAGE plpgsql
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  query_embedding extensions.halfvec;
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
$function$
;

CREATE OR REPLACE FUNCTION public.match_interest_items(p_phrase text, p_model text, p_count integer, p_min_similarity double precision, p_levels text[] DEFAULT NULL::text[], p_place_type text DEFAULT NULL::text, p_place_id text DEFAULT NULL::text)
 RETURNS TABLE(id uuid, item_type text, title text, jurisdiction_level text, stage text, url text, legislation_id uuid, last_activity_at timestamp with time zone, next_event_at timestamp with time zone, similarity double precision)
 LANGUAGE plpgsql
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  query_embedding extensions.halfvec;
  place_keys text[];
  levels text[] := p_levels;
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

  -- Place: exact search over the place's items (thousands at most for NYC)
  if place_keys is not null then
    return query
      with keys as (
        select split_part(k, ':', 1) as place_type, substr(k, strpos(k, ':') + 1) as place_id
        from unnest(place_keys) k
      ),
      candidates as materialized (
        select cip.content_item_id
        from content_item_places cip
        join keys on keys.place_type = cip.place_type and keys.place_id = cip.place_id
      ),
      -- Materialized so each distance is computed once (~200 ms for all of NYC)
      scored as materialized (
        select ce.content_item_id, 1 - (ce.embedding <=> query_embedding) as similarity
        from content_embeddings ce
        where ce.model = p_model and ce.content_item_id in (select content_item_id from candidates)
      )
      select ci.id, ci.item_type, ci.title, ci.jurisdiction_level, ci.stage, ci.url, ci.legislation_id,
             ci.last_activity_at, ci.next_event_at, s.similarity
      from scored s
      join content_items ci on ci.id = s.content_item_id
      where not ci.is_dead
        and (levels is null or ci.jurisdiction_level = any(levels))
        and s.similarity >= p_min_similarity
      order by s.similarity desc
      limit p_count;
    return;
  end if;

  -- No place: HNSW, with the model as a literal so the partial index applies
  perform set_config('hnsw.iterative_scan', 'relaxed_order', true);
  perform set_config('hnsw.ef_search', '100', true);

  return query execute format($q$
    select * from (
      select ci.id, ci.item_type, ci.title, ci.jurisdiction_level, ci.stage, ci.url, ci.legislation_id,
             ci.last_activity_at, ci.next_event_at,
             1 - (ce.embedding <=> $1) as similarity
      from content_embeddings ce
      join content_items ci on ci.id = ce.content_item_id
      where ce.model = %L
        and not ci.is_dead
        and ($2::text[] is null or ci.jurisdiction_level = any($2))
      order by ce.embedding <=> $1
      limit $3
    ) nearest
    where nearest.similarity >= $4
    order by nearest.similarity desc
  $q$, p_model)
  using query_embedding, levels, p_count, p_min_similarity;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.match_phrase_items(p_phrase text, p_model text, p_count integer, p_min_similarity double precision, p_levels text[] DEFAULT NULL::text[])
 RETURNS TABLE(id uuid, item_type text, title text, jurisdiction_level text, stage text, url text, legislation_id uuid, similarity double precision)
 LANGUAGE plpgsql
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  query_embedding extensions.halfvec;
begin
  select ip.embedding into query_embedding
  from interest_phrases ip
  where ip.normalized_phrase = p_phrase and ip.model = p_model;

  if query_embedding is null then
    return;
  end if;

  perform set_config('hnsw.iterative_scan', 'relaxed_order', true);
  perform set_config('hnsw.ef_search', '100', true);

  return query execute format($q$
    select * from (
      select ci.id, ci.item_type, ci.title, ci.jurisdiction_level, ci.stage, ci.url, ci.legislation_id,
             1 - (ce.embedding <=> $1) as similarity
      from content_embeddings ce
      join content_items ci on ci.id = ce.content_item_id
      where ce.model = %L
        and not ci.is_dead
        and ($2::text[] is null or ci.jurisdiction_level = any($2))
      order by ce.embedding <=> $1
      limit $3
    ) nearest
    where nearest.similarity >= $4
    order by nearest.similarity desc
  $q$, p_model)
  using query_embedding, p_levels, p_count, p_min_similarity;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.store_interest_phrase(p_phrase text, p_model text, p_embedding text)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'public'
AS $function$
  insert into interest_phrases (normalized_phrase, model, embedding, hit_count)
  values (p_phrase, p_model, p_embedding::extensions.halfvec, 1)
  on conflict (normalized_phrase) do update set
    model     = excluded.model,
    embedding = excluded.embedding,
    hit_count = interest_phrases.hit_count + 1;
$function$
;

CREATE OR REPLACE FUNCTION public.store_interest_phrase_parsed(p_phrase text, p_model text, p_topic_text text, p_place_type text, p_place_id text, p_parse_method text, p_parse_pending boolean, p_embedding text DEFAULT NULL::text, p_copy_from text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v extensions.halfvec;
begin
  if p_embedding is not null then
    v := p_embedding::extensions.halfvec;
  else
    select embedding into v from interest_phrases
    where normalized_phrase = p_copy_from and model = p_model;
  end if;
  if v is null then
    raise exception 'No embedding for phrase %', p_phrase;
  end if;

  insert into interest_phrases (
    normalized_phrase, model, embedding, hit_count,
    topic_text, place_type, place_id, parse_method, parse_pending
  )
  values (p_phrase, p_model, v, 1, p_topic_text, p_place_type, p_place_id, p_parse_method, p_parse_pending)
  on conflict (normalized_phrase) do update set
    model              = excluded.model,
    embedding          = excluded.embedding,
    hit_count          = interest_phrases.hit_count + 1,
    topic_text         = excluded.topic_text,
    place_type         = excluded.place_type,
    place_id           = excluded.place_id,
    parse_method       = excluded.parse_method,
    parse_pending      = excluded.parse_pending,
    parse_requested_at = null,
    parse_raw          = null;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.topic_candidates(p_topic_id uuid, p_model text, p_count integer)
 RETURNS TABLE(id uuid, similarity double precision, tagged boolean)
 LANGUAGE plpgsql
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  topic_embedding extensions.halfvec;
begin
  select te.embedding into topic_embedding
  from topic_embeddings te where te.topic_id = p_topic_id and te.model = p_model;

  perform set_config('hnsw.iterative_scan', 'relaxed_order', true);
  perform set_config('hnsw.ef_search', '400', true);

  return query execute format($q$
    with nearest as (
      select ce.content_item_id as id, 1 - (ce.embedding <=> $1) as similarity
      from content_embeddings ce
      join content_items ci on ci.id = ce.content_item_id
      where $1 is not null and ce.model = %L and not ci.is_dead
      order by ce.embedding <=> $1
      limit $2
    ),
    tagged as (
      select cit.content_item_id as id,
             case when $1 is null then null else 1 - (ce.embedding <=> $1) end as similarity
      from content_item_topics cit
      join content_items ci on ci.id = cit.content_item_id and not ci.is_dead
      left join content_embeddings ce on ce.content_item_id = cit.content_item_id and ce.model = %L
      where cit.topic_id = $3
    )
    select coalesce(t.id, n.id), coalesce(t.similarity, n.similarity), t.id is not null
    from nearest n
    full join tagged t on t.id = n.id
  $q$, p_model, p_model)
  using topic_embedding, p_count, p_topic_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.topic_contrast_candidates(p_topic_id uuid, p_model text, p_count integer, p_proto_weight double precision)
 RETURNS TABLE(id uuid, similarity double precision, contrast double precision, tagged boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'extensions'
AS $function$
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
                                   from unnest(te.embedding::real[], c.c::real[]) with ordinality u(a, b, i))::extensions.halfvec)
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
$function$
;
