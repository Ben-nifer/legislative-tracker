-- ============================================================
-- Read-only export queries behind supabase/seed/ (scripts/dev/build-seed.mjs).
-- Run against the live DB (a read-only connection or the Supabase MCP
-- execute_sql), save each result as JSON rows and merge them into one file:
--   { "items": [...all item pages], "legislation": [...all pages], "base": <BASE row's j> }
-- then: node scripts/dev/build-seed.mjs live-slice.json
-- Selection: every live content item + 10 dead items per item_type (for detail
-- pages) and the legislation rows they link to. NO user data is selected.
-- Vectors: int8 with a per-vector max-abs scale, written "maxabs:base64".
-- ============================================================

-- ITEMS: run with OFFSET_N = 0, 400, 800, ... until a page comes back empty
with sel as (select id from content_items where not is_dead
  union select id from (select id, row_number() over (partition by item_type order by md5(id::text)) r from content_items where is_dead) d where r <= 10),
page as (select ci.* from content_items ci where id in (select id from sel) order by id offset OFFSET_N limit 400)
select ci.id, case s.slug when 'nyc-legistar' then 'L' else 'P' end src, ci.external_id x, ci.item_type it, ci.title t, ci.summary s, ci.url u, ci.jurisdiction_level lv,
  ci.legislature_id is not null lg, ci.stage st, ci.status_raw sr, ci.introduced_at ia, ci.last_activity_at la, ci.next_event_at ne, ci.is_dead dd, ci.legislation_id li, ci.metadata md, ci.content_hash ch,
  (select string_agg(place_type||':'||place_id, ',' order by place_type, place_id) from content_item_places where content_item_id=ci.id) pl,
  (select string_agg(p.legislator_id::text||':'||p.role, ',' order by p.role, p.legislator_id) from content_item_people p where p.content_item_id=ci.id) pp,
  (select string_agg(topic_id::text, ',' order by topic_id) from content_item_topics where content_item_id=ci.id) tp,
  (select m::text||':'||replace(encode(decode((select string_agg(lpad(to_hex((round(x/m*127)::int+128)),2,'0'),'' order by o) from unnest(ce.embedding::real[]) with ordinality u(x,o)),'hex'),'base64'),E'\n','')
     from content_embeddings ce, lateral (select max(abs(x)) m from unnest(ce.embedding::real[]) x) s where ce.content_item_id=ci.id and ce.model='voyage-3.5') v,
  (select content_hash from content_embeddings ce where ce.content_item_id=ci.id and ce.model='voyage-3.5') vh
from page ci join sources s on s.id=ci.source_id order by ci.id;

-- LEGISLATION: OFFSET_N = 0, 900, 1800, 2700
with sel as (select id from content_items where not is_dead
  union select id from (select id, row_number() over (partition by item_type order by md5(id::text)) r from content_items where is_dead) d where r <= 10),
lid as (select distinct legislation_id id from content_items where id in (select id from sel) and legislation_id is not null),
page as (select l.* from legislation l where id in (select id from lid) order by id offset OFFSET_N limit 900)
select l.id, l.legislature_id, l.file_number, l.slug, l.title, l.status, l.type, l.intro_date, l.last_action_date, l.ai_summary, l.official_summary, l.short_summary, l.committee_id, l.legistar_url, l.full_text_url, l.created_at,
 (select string_agg(topic_id::text, ',') from legislation_topics where legislation_id=l.id) tp,
 (select string_agg(legislator_id::text||':'||case when is_primary then 'p' else 's' end, ',') from sponsorships where legislation_id=l.id) sp,
 (select json_agg(json_build_array(action_date, action_text, action_body_name, passed_flag, sequence) order by action_date, sequence) from legislation_history where legislation_id=l.id) h
from page l order by l.id;

-- BASE: one row, column j
select json_build_object(
 'legislatures', (select json_agg(l) from legislatures l),
 'sources', (select json_agg(s) from sources s),
 'topics', (select json_agg(json_build_object('id',t.id,'name',t.name,'slug',t.slug,'legislature_id',t.legislature_id,'created_at',t.created_at,'hash',te.content_hash,
     'v',(select m::text||':'||replace(encode(decode((select string_agg(lpad(to_hex((round(x/m*127)::int+128)),2,'0'),'' order by o) from unnest(te.embedding::real[]) with ordinality u(x,o)),'hex'),'base64'),E'\n','') from (select max(abs(x)) m from unnest(te.embedding::real[]) x) s))) from topics t left join topic_embeddings te on te.topic_id=t.id and te.model='voyage-3.5'),
 'phrases', (select json_agg(json_build_object('p',ip.normalized_phrase,'topic_text',ip.topic_text,'place_type',ip.place_type,'place_id',ip.place_id,'parse_method',ip.parse_method,'model',ip.model,
     'v',(select m::text||':'||replace(encode(decode((select string_agg(lpad(to_hex((round(x/m*127)::int+128)),2,'0'),'' order by o) from unnest(ip.embedding::real[]) with ordinality u(x,o)),'hex'),'base64'),E'\n','') from (select max(abs(x)) m from unnest(ip.embedding::real[]) x) s))) from interest_phrases ip),
 'legislators', (select json_agg(json_build_object('id',id,'legislature_id',legislature_id,'full_name',full_name,'slug',slug,'district',district,'borough',borough,'party',party,'title',title,'photo_url',photo_url,'legistar_id',legistar_id,'is_active',is_active,'is_manual',is_manual,'term_start',term_start,'website_url',website_url,'caucuses',caucuses,'neighborhoods',neighborhoods,'community_boards',community_boards)) from legislators),
 'committees', (select json_agg(c) from committees c),
 'ranking_config', (select json_agg(json_build_object('version',version,'weights',weights,'params',params,'active',active,'note',note,'created_at',created_at) order by version) from ranking_config),
 'events', (select json_agg(e) from events e),
 'memberships', (select json_agg(json_build_object('legislator_id',legislator_id,'committee_id',committee_id,'is_chair',is_chair,'start_date',start_date,'end_date',end_date)) from legislator_committee_memberships)
) j;
