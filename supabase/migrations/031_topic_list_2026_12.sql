-- ============================================================
-- 031 — Final topic list (Government Expert brief 2026-12 §4; sprint C2)
-- 27 topics → 24 chips + 1 hidden topic:
--   • merge 6 duplicate pairs into the member with more tagged items (its slug survives,
--     so the fewest tags move; names come from the brief, whatever slug survives)
--   • rename 9 topics to the brief's chip names
--   • add Criminal Justice, Consumer Protection, Animals and the hidden Street Names & Honors
-- Re-runnable: each merge only runs while the merged-away topic still exists. Tags, legislation
-- tags and follows move to the survivor first (ON CONFLICT DO NOTHING for rows it already
-- has); only then is the duplicate topic deleted, which also drops its embedding.
-- Descriptions (the topics' embedding text) live in src/lib/embeddings/embed-content.ts; the
-- next embed-content cron re-embeds every renamed or new topic (its text hash changed).
-- Rollback: not automatic (merged tags can't be told apart afterwards). Restore from the
-- pre-apply backup, or re-create the 6 topics and let the summarizer re-tag.
-- ============================================================

-- Hidden topics are searchable and rankable but not offered as chips (onboarding S4, settings)
alter table topics add column if not exists hidden boolean not null default false;

-- ============================================================
-- 1. MERGES: (merged away → survivor)
-- ============================================================

do $$
declare
  r record;
  from_id uuid;
  into_id uuid;
begin
  for r in
    select * from (values
      ('housing-rent',     'housing'),
      ('land-use',         'land-use-zoning'),
      ('finance-budget',   'budget-finance'),
      ('senior-services',  'seniors'),
      ('youth-services',   'youth-families'),
      ('civil-rights',     'civil-rights-equity')
    ) as v(src, dst)
  loop
    select id into from_id from topics where slug = r.src;
    select id into into_id from topics where slug = r.dst;
    if from_id is null then
      continue; -- already merged
    end if;
    if into_id is null then
      raise exception 'Topic merge %: survivor % is missing; nothing changed', r.src, r.dst;
    end if;

    insert into content_item_topics (content_item_id, topic_id)
    select content_item_id, into_id from content_item_topics where topic_id = from_id
    on conflict do nothing;

    insert into legislation_topics (legislation_id, topic_id)
    select legislation_id, into_id from legislation_topics where topic_id = from_id
    on conflict do nothing;

    insert into topic_follows (user_id, topic_id, created_at)
    select user_id, into_id, created_at from topic_follows where topic_id = from_id
    on conflict do nothing;

    -- Everything now also points at the survivor; the cascade removes the duplicate's rows
    delete from topics where id = from_id;
    delete from widget_cache where widget_key = 'topic:' || r.src;
  end loop;
end $$;

-- ============================================================
-- 2. NAMES (slug → chip name)
-- ============================================================

update topics t set name = v.name
from (values
  ('housing',               'Housing'),
  ('land-use-zoning',       'Land Use & Zoning'),
  ('budget-finance',        'Budget & Taxes'),
  ('seniors',               'Seniors'),
  ('youth-families',        'Youth & Families'),
  ('civil-rights-equity',   'Civil Rights'),
  ('environment',           'Climate & Environment'),
  ('technology',            'Technology & Privacy'),
  ('cultural-affairs',      'Arts & Culture'),
  ('government-operations', 'Government & Elections'),
  ('labor-workers-rights',  'Labor & Workers')
) as v(slug, name)
where t.slug = v.slug and t.name is distinct from v.name;

-- ============================================================
-- 3. NEW TOPICS (same legislature as the existing list)
-- ============================================================

insert into topics (legislature_id, name, slug, hidden)
select l.legislature_id, v.name, v.slug, v.hidden
from (values
  ('Criminal Justice',      'criminal-justice',    false),
  ('Consumer Protection',   'consumer-protection', false),
  ('Animals',               'animals',             false),
  ('Street Names & Honors', 'street-names-honors', true)
) as v(name, slug, hidden)
cross join (select legislature_id from topics where slug = 'housing' limit 1) l
on conflict (legislature_id, slug) do nothing;

update topics set hidden = true where slug = 'street-names-honors' and not hidden;

-- ============================================================
-- 4. RELATED-TOPIC SUGGESTIONS (D18) never offer a hidden topic
-- (Government Expert review 4.4). Same signature as 022; grants are kept.
-- The summarizer still sees hidden topics: it reads the topics table directly.
-- ============================================================

create or replace function match_phrase_topics(
  p_phrase text,
  p_model text,
  p_count integer,
  p_min_similarity double precision
)
returns table (id uuid, name text, slug text, similarity double precision)
language sql
stable
set search_path = public, extensions
as $$
  select t.id, t.name, t.slug, 1 - (te.embedding <=> ip.embedding) as similarity
  from interest_phrases ip
  join topic_embeddings te on te.model = ip.model
  join topics t on t.id = te.topic_id
  where ip.normalized_phrase = p_phrase and ip.model = p_model
    and not t.hidden
    and 1 - (te.embedding <=> ip.embedding) >= p_min_similarity
  order by te.embedding <=> ip.embedding
  limit p_count;
$$;
