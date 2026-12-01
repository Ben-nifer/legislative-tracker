import type { Client } from 'pg'
import type { ItemFields, TopicCandidate } from '../../../src/lib/ranking/score'

// Candidate SQL for the offline recommendation eval (docs/engineering/recs-eval-2026-12.md).
// Self-contained SELECTs (CTEs only): runs on the local stack AND on the live DB through a
// read-only connection, so it can't call migration-030 functions. It mirrors them:
//   v2 (024/025): top-N nearest by cosine above a floor (+ tagged items for chips)
//   v3 (030):     the same, plus lexical matches (stored search_tsv), plus chip prototypes
// Search is exact (no HNSW) so results don't depend on ANN recall.
// `parity` in run.ts checks these against the 030 functions inside BEGIN … ROLLBACK.

export const MODEL = 'voyage-3.5'

// Same expression as content_items.search_tsv (migration 030)
const TSV = `setweight(to_tsvector('english', coalesce(ci.title, '')), 'A') || setweight(to_tsvector('english', coalesce(ci.summary, '')), 'B')`

export interface EvalCandidate extends TopicCandidate {
  inVec: boolean // among the top-N nearest of the query vector (v2's candidate set)
  simProto?: number | null // chips: similarity to the prototype vector
  inProto?: boolean // chips: among the top-N nearest of the prototype
}

const ITEM_COLS = `ci.id, ci.title, ci.item_type, ci.jurisdiction_level, ci.stage, ci.url, ci.legislation_id,
  ci.last_activity_at, ci.next_event_at,
  (select cip.legislator_id from content_item_people cip where cip.content_item_id = ci.id and cip.role = 'primary_sponsor' order by cip.legislator_id limit 1) as primary_sponsor_id`

function toItem(r: Record<string, unknown>): ItemFields {
  return {
    id: r.id as string,
    title: r.title as string,
    itemType: r.item_type as string,
    jurisdictionLevel: r.jurisdiction_level as string,
    stage: (r.stage as string | null) ?? null,
    url: r.url as string,
    legislationId: (r.legislation_id as string | null) ?? null,
    lastActivityAt: new Date(r.last_activity_at as string).toISOString(),
    nextEventAt: r.next_event_at ? new Date(r.next_event_at as string).toISOString() : null,
    primarySponsorId: (r.primary_sponsor_id as string | null) ?? null,
  }
}

export { lexicalText } from '../../../src/lib/ranking/retrieval'

// A query vector as pgvector text: a cached phrase, a topic, or a proxy (see run.ts)
export async function phraseVector(db: Client, phrase: string): Promise<string | null> {
  const { rows } = await db.query(`select embedding::text v from interest_phrases where normalized_phrase = $1 and model = $2`, [phrase, MODEL])
  return rows[0]?.v ?? null
}

export async function topicVector(db: Client, slug: string): Promise<string | null> {
  const { rows } = await db.query(
    `select te.embedding::text v from topic_embeddings te join topics t on t.id = te.topic_id where t.slug = $1 and te.model = $2`,
    [slug, MODEL]
  )
  return rows[0]?.v ?? null
}

// Proxy for a phrase with no stored vector: centroid of the given (grade-2) items plus the
// mean "query offset" of the cached phrases (phrase vector − centroid of its 3 nearest items).
// Leave-one-out on the 12 cached phrases: correlation with the real query's similarities
// 0.45–0.89, but similarities run ~0.15 high, so absolute floors are not meaningful for proxies.
export async function proxyVector(db: Client, itemIds: string[]): Promise<string | null> {
  if (!itemIds.length) return null
  const { rows } = await db.query(
    `with q as (select embedding e from interest_phrases where place_type is null and model = $2),
     live as (select ce.embedding e from content_embeddings ce join content_items ci on ci.id = ce.content_item_id and not ci.is_dead where ce.model = $2),
     diffs as (select q.e - (select l2_normalize(avg(t.e)) from (select live.e from live order by live.e <=> q.e limit 3) t) d from q)
     select l2_normalize(
       (select l2_normalize(avg(ce.embedding)) from content_embeddings ce where ce.model = $2 and ce.content_item_id::text like any($1))
       + (select avg(d) from diffs))::text v`,
    [itemIds.map((id) => `${id}%`), MODEL]
  )
  return rows[0]?.v ?? null
}

// Expanded place keys ("type:id") as in expand_place (023)
export async function placeKeys(db: Client, place: { type: string; id: string } | null): Promise<string[] | null> {
  if (!place) return null
  if (place.type === 'federal') return null
  const { rows } = await db.query(`select expand_place($1, $2) k`, [place.type, place.id])
  return rows[0]?.k ?? null
}

// Typed interest: union of the top-N nearest (sim ≥ minSim) and lexical matches, in the place if any
export async function interestCandidates(
  db: Client,
  opts: { vector: string; lexical: string | null; placeKeys: string[] | null; levels: string[] | null; count: number; minSim: number; lexMinCoverage: number }
): Promise<EvalCandidate[]> {
  const { rows } = await db.query(
    `with q as (
       select $1::extensions.vector v,
              case when $2::text is null then null
                   else (select array_agg(distinct lexeme) from unnest(to_tsvector('english', $2::text))) end lex
     ),
     scope as materialized (
       select ci.id, 1 - (ce.embedding <=> q.v) sim, ${TSV} tsv
       from content_items ci
       join content_embeddings ce on ce.content_item_id = ci.id and ce.model = '${MODEL}', q
       where not ci.is_dead
         and ($4::text[] is null or ci.jurisdiction_level = any($4))
         and ($3::text[] is null or exists (
               select 1 from content_item_places cip
               where cip.content_item_id = ci.id and cip.place_type || ':' || cip.place_id = any($3)))
     ),
     vec as (select id from scope where sim >= $6 order by sim desc limit $5),
     lexcov as (
       select s.id,
              (select count(*) from unnest(q.lex) l where s.tsv @@ (quote_literal(l) || ':A')::tsquery)::float / cardinality(q.lex) title_cov,
              (select count(*) from unnest(q.lex) l where s.tsv @@ quote_literal(l)::tsquery)::float / cardinality(q.lex) all_cov
       from scope s, q where q.lex is not null and cardinality(q.lex) > 0
     )
     select ${ITEM_COLS}, s.sim, coalesce(l.title_cov, 0) title_cov, coalesce(l.all_cov, 0) all_cov, s.id in (select id from vec) in_vec
     from scope s
     join content_items ci on ci.id = s.id
     left join lexcov l on l.id = s.id
     where s.id in (select id from vec) or coalesce(l.all_cov, 0) >= $7`,
    [opts.vector, opts.lexical, opts.placeKeys, opts.levels, opts.count, opts.minSim, opts.lexMinCoverage]
  )
  return rows.map((r) => ({
    item: toItem(r),
    similarity: Number(r.sim),
    tagged: false,
    lexical: { title: Number(r.title_cov), all: Number(r.all_cov) },
    inVec: r.in_vec,
  }))
}

// Topic chip: tagged items (any of the merged topic ids) ∪ top-N nearest of the topic vector
// ∪ top-N by topic contrast. Prototype = l2((1-w)·topic vector + w·centroid of tagged items);
// contrast = e·(prototype − mean of all topics' prototypes), i.e. similarity to this topic
// minus the item's mean similarity to every topic (mirrors topic_contrast_candidates, 030).
export async function chipCandidates(
  db: Client,
  opts: { topicIds: string[]; vector: string; prototypeWeight: number; count: number }
): Promise<EvalCandidate[]> {
  const blend = (v: string, c: string) =>
    `l2_normalize((select array_agg(a * (1 - $3::real) + coalesce(b, 0) * $3::real order by i)
       from unnest((${v})::real[], (${c})::real[]) with ordinality u(a, b, i))::extensions.vector)`
  const { rows } = await db.query(
    `with tagged as (select distinct cit.content_item_id id from content_item_topics cit where cit.topic_id = any($2::uuid[])),
     cen as (select cit.topic_id, l2_normalize(avg(ce.embedding)) c
             from content_item_topics cit join content_embeddings ce on ce.content_item_id = cit.content_item_id and ce.model = '${MODEL}'
             group by cit.topic_id),
     protos as (select ${blend('te.embedding', 'cen.c')} p
                from topic_embeddings te left join cen on cen.topic_id = te.topic_id where te.model = '${MODEL}'),
     target as (select ${blend('$1::extensions.vector', `(select l2_normalize(avg(ce.embedding)) from content_embeddings ce
                  where ce.model = '${MODEL}' and ce.content_item_id in (select id from tagged))`)} p),
     contrast as (select target.p - (select avg(p) from protos) q, target.p from target),
     scope as materialized (
       select ce.content_item_id id, 1 - (ce.embedding <=> $1::extensions.vector) sim, 1 - (ce.embedding <=> k.p) sim_p,
              -(ce.embedding <#> k.q) contrast
       from content_embeddings ce join content_items ci on ci.id = ce.content_item_id and not ci.is_dead, contrast k
       where ce.model = '${MODEL}'
     ),
     near_t as (select id from scope order by sim desc limit $4),
     near_c as (select id from scope order by contrast desc limit $4)
     select ${ITEM_COLS}, s.sim, s.sim_p, s.contrast, s.id in (select id from tagged) tagged,
            s.id in (select id from near_t) in_vec, s.id in (select id from near_c) in_proto
     from scope s join content_items ci on ci.id = s.id
     where s.id in (select id from tagged) or s.id in (select id from near_t) or s.id in (select id from near_c)`,
    [opts.vector, opts.topicIds, opts.prototypeWeight, opts.count]
  )
  return rows.map((r) => ({
    item: toItem(r),
    similarity: Number(r.sim),
    simProto: Number(r.sim_p),
    contrast: Number(r.contrast),
    tagged: r.tagged,
    inVec: r.in_vec,
    inProto: r.in_proto,
  }))
}

// Pairs among the given items at or above minSim (near-duplicate suppression and the dup metric)
export async function similarPairs(db: Client, ids: string[], minSim: number): Promise<{ a: string; b: string; sim: number }[]> {
  if (ids.length < 2) return []
  const { rows } = await db.query(
    `with x as (select content_item_id id, embedding e from content_embeddings where model = '${MODEL}' and content_item_id = any($1::uuid[]))
     select a.id a, b.id b, 1 - (a.e <=> b.e) sim from x a join x b on a.id < b.id where 1 - (a.e <=> b.e) >= $2`,
    [ids, minSim]
  )
  return rows.map((r) => ({ a: r.a, b: r.b, sim: Number(r.sim) }))
}

// Importance per item: the item_importance table (live, or after rank:local), or a snapshot
export async function importanceFromDb(db: Client): Promise<Map<string, number>> {
  const { rows } = await db.query(`select content_item_id id, score from item_importance`)
  return new Map(rows.map((r) => [r.id as string, Number(r.score)]))
}

export async function topicIdsBySlug(db: Client, slugs: string[]): Promise<string[]> {
  const { rows } = await db.query(`select id from topics where slug = any($1)`, [slugs])
  return rows.map((r) => r.id as string)
}
