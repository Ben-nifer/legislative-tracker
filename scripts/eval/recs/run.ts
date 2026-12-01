// Offline evaluation of topic-widget retrieval (C1). docs/engineering/recs-eval-2026-12.md
//
//   npm run eval:recs                       # all queries, all methods, summary + per-query table
//   npm run eval:recs -- --pool             # list unjudged items in the methods' top 10 (for judging)
//   npm run eval:recs -- --md out.md        # also write the markdown report tables
//   DATABASE_URL=postgres://…  npm run eval:recs   # any DB; read-only is enough (SELECTs only)
//
// Ranking runs through the production code (src/lib/ranking/score.ts) with each method's
// ranking_config; only candidate generation is SQL (candidates.ts). Defaults are pinned for
// reproducibility: now = 2026-12-01T12:00Z, importance = the live snapshot in fixtures/.

import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from 'pg'
import type { RankingConfig, RetrievalParams } from '../../../src/lib/ranking/config'
import { RETRIEVAL_V3 } from '../../../src/lib/ranking/retrieval'
import { WIDGET_CACHE_SIZE, applySponsorCap, nearDuplicateLookup, rankTopic, type TopicMode } from '../../../src/lib/ranking/score'
import { buildGazetteer, detectPlace } from '../../../src/lib/embeddings/places'
import { normalizePhrase } from '../../../src/lib/embeddings/normalize'
import {
  type EvalCandidate,
  chipCandidates,
  importanceFromDb,
  interestCandidates,
  lexicalText,
  phraseVector,
  placeKeys,
  proxyVector,
  similarPairs,
  topicIdsBySlug,
  topicVector,
} from './candidates'
import { type Grades, type QueryMetrics, queryMetrics, summarize } from './metrics'

const HERE = dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const flag = (name: string) => args.includes(`--${name}`)
const opt = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback
}

const NOW = new Date(opt('now', '2026-12-01T12:00:00Z'))
const DB_URL = process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
const IMPORTANCE = opt('importance', join(HERE, 'fixtures', 'importance-2026-12-01.json')) // or "db"
const ONLY = opt('only', '') // comma-separated query ids
const DUP_SIM = 0.95

interface Query {
  id: string
  n: number | null
  query: string
  type: 'chip' | 'typed' | 'place'
  topics?: string[]
  vector: { kind: 'topic'; slug: string } | { kind: 'phrase' | 'paraphrase'; phrase: string } | { kind: 'proxy'; ids: string[] }
  noMatch: boolean
}

interface Qrels {
  rubric: string
  judge: string
  judged_at: string
  judgments: Record<string, Grades> // query id → item id prefix (8 hex chars) → grade
  notes?: Record<string, string>
}

// ---- Methods ------------------------------------------------------------------------
// Each method = a retrieval config (null = v2) + which candidate set it reads.
const OFF = 9 // a coverage/similarity no candidate reaches: switches a feature off
interface Method {
  key: string
  label: string
  retrieval: RetrievalParams | null
  chipProto: boolean // chips: candidates/similarity from the prototype instead of the topic vector
}
const NO_CHIP = { ...RETRIEVAL_V3, chip: undefined }
const METHODS: Method[] = [
  { key: 'v2', label: 'v2 baseline (fixed floor 0.30)', retrieval: null, chipProto: false },
  {
    key: 'floor',
    label: '+ adaptive floor (typed)',
    retrieval: { ...NO_CHIP, interest: { ...RETRIEVAL_V3.interest, lexical_min_coverage: OFF }, dedup_similarity: OFF },
    chipProto: false,
  },
  { key: 'hybrid', label: '+ lexical (hybrid, typed)', retrieval: { ...NO_CHIP, dedup_similarity: OFF }, chipProto: false },
  { key: 'proto', label: '+ topic contrast (chips)', retrieval: { ...RETRIEVAL_V3, dedup_similarity: OFF }, chipProto: true },
  { key: 'v3', label: 'v3 = all + near-dup suppression', retrieval: RETRIEVAL_V3, chipProto: true },
]

async function loadConfig(db: Client): Promise<RankingConfig> {
  // The v2 row (weights decided in D24/D25) is the base for every method
  const { rows } = await db.query(`select version, weights, params from ranking_config where note like 'v2 %' order by version limit 1`)
  if (!rows[0]) throw new Error('ranking_config v2 not found')
  const c = rows[0] as RankingConfig
  delete (c.params as { retrieval?: unknown }).retrieval
  return c
}

async function loadImportance(db: Client): Promise<(id: string) => number> {
  if (IMPORTANCE === 'db') {
    const m = await importanceFromDb(db)
    return (id) => m.get(id) ?? 0
  }
  const snap = JSON.parse(readFileSync(IMPORTANCE, 'utf8')) as { scores: Record<string, number> }
  return (id) => snap.scores[id] ?? 0
}

function candidatesFor(method: Method, all: EvalCandidate[], mode: TopicMode): EvalCandidate[] {
  if (mode === 'chip') {
    return all
      .filter((c) => c.tagged || (method.chipProto ? c.inProto : c.inVec))
      .map((c) => (method.chipProto ? { ...c, similarity: c.simProto ?? null } : { ...c, contrast: undefined }))
  }
  if (!method.retrieval) return all.filter((c) => c.inVec).map((c) => ({ ...c, lexical: undefined }))
  return all
}

interface Resolved {
  q: Query
  mode: TopicMode
  vectorKind: string
  topicText: string
  place: string | null
  candidates: EvalCandidate[]
}

async function resolveQuery(db: Client, q: Query, gazetteer: ReturnType<typeof buildGazetteer>, config: RankingConfig): Promise<Resolved | null> {
  const vectorKind = q.vector.kind
  if (q.type === 'chip') {
    const topicIds = await topicIdsBySlug(db, q.topics ?? [])
    const vector = q.vector.kind === 'topic' ? await topicVector(db, q.vector.slug) : q.vector.kind === 'proxy' ? await proxyVector(db, q.vector.ids) : null
    if (!vector) return null
    const candidates = await chipCandidates(db, {
      topicIds,
      vector,
      prototypeWeight: topicIds.length ? RETRIEVAL_V3.chip.prototype_weight : 0,
      count: config.params.topic_candidate_count,
    })
    return { q, mode: 'chip', vectorKind, topicText: q.query, place: null, candidates }
  }
  const normalized = normalizePhrase(q.query)
  const parse = detectPlace(normalized, gazetteer)
  const vector =
    q.vector.kind === 'phrase' || q.vector.kind === 'paraphrase'
      ? await phraseVector(db, q.vector.phrase)
      : q.vector.kind === 'proxy'
        ? await proxyVector(db, q.vector.ids)
        : null
  if (!vector) return null
  const place = parse.place ? { type: parse.place.type, id: parse.place.id } : null
  const candidates = await interestCandidates(db, {
    vector,
    lexical: lexicalText(parse.topicText),
    placeKeys: await placeKeys(db, place),
    levels: place?.type === 'federal' ? ['federal'] : null,
    count: config.params.topic_candidate_count,
    minSim: 0.25,
    lexMinCoverage: 0.5,
  })
  return { q, mode: place ? 'interest_place' : 'interest', vectorKind, topicText: parse.topicText, place: place ? `${place.type}:${place.id}` : null, candidates }
}

function rankFor(r: Resolved, method: Method, base: RankingConfig, importance: (id: string) => number, dup?: (a: string, b: string) => boolean) {
  const config: RankingConfig = { ...base, params: { ...base.params, ...(method.retrieval ? { retrieval: method.retrieval } : {}) } }
  const ranked = rankTopic(candidatesFor(method, r.candidates, r.mode), { config, now: NOW, importance }, r.mode)
  const useDup = method.retrieval && method.retrieval.dedup_similarity <= 1 ? dup : undefined
  return applySponsorCap(ranked, config.params.sponsor_cap, 5, useDup).slice(0, WIDGET_CACHE_SIZE)
}

// Judgments are keyed by the first 8 hex chars of the item id (compact; no collisions among
// live items). Returns a lookup that accepts full ids.
function byPrefix(grades: Grades): Grades {
  return new Proxy(grades, {
    get: (target, key: string) => target[key.slice(0, 8)],
    has: (target, key: string) => key.slice(0, 8) in target,
    ownKeys: (target) => Reflect.ownKeys(target),
    getOwnPropertyDescriptor: (target, key) => Reflect.getOwnPropertyDescriptor(target, key),
  })
}

const BOILERPLATE = /^A Local Law (to amend [^,]*?(, and [^,]*?)?, )?in relation to /i
const short = (t: string, n: number) => (t.length > n ? t.slice(0, n - 1) + '…' : t)

async function main() {
  const queries = (JSON.parse(readFileSync(join(HERE, 'queries.json'), 'utf8')).queries as Query[]).filter(
    (q) => !ONLY || ONLY.split(',').includes(q.id)
  )
  const qrels = JSON.parse(readFileSync(join(HERE, 'qrels.json'), 'utf8')) as Qrels
  const db = new Client({ connectionString: DB_URL })
  await db.connect()
  await db.query(`set statement_timeout = '120s'`)
  const base = await loadConfig(db)
  const importance = await loadImportance(db)
  const { rows: placeRows } = await db.query(`select place_type, place_id, name, aliases, covered from places`)
  const gazetteer = buildGazetteer(placeRows)

  if (flag('parity')) {
    await parity(db, queries, gazetteer, base)
    await db.end()
    return
  }
  if (flag('sweep')) {
    await sweep(db, queries, qrels, gazetteer, base, importance)
    await db.end()
    return
  }

  const results: { q: Query; tier: 'real' | 'proxy'; vectorKind: string; place: string | null; per: Record<string, { ids: string[]; m: QueryMetrics }> }[] = []
  const poolIds = new Map<string, Set<string>>()

  for (const q of queries) {
    const r = await resolveQuery(db, q, gazetteer, base)
    const judged = byPrefix(qrels.judgments[q.id] ?? {})
    if (!r) {
      if (flag('pool')) await printLexicalPool(db, q, gazetteer, judged)
      else console.error(`skip ${q.id} "${q.query}": no vector yet (proxy without judged items)`)
      continue
    }
    const first = METHODS.map((m) => rankFor(r, m, base, importance))
    const union = [...new Set(first.flatMap((list) => list.slice(0, 20).map((i) => i.id)))]
    const pairs = await similarPairs(db, union, DUP_SIM)
    const dup = nearDuplicateLookup(pairs)
    const per: Record<string, { ids: string[]; m: QueryMetrics }> = {}
    METHODS.forEach((m) => {
      const ids = rankFor(r, m, base, importance, dup).map((i) => i.id)
      per[m.key] = { ids, m: queryMetrics(ids, judged, dup) }
      for (const id of ids.slice(0, 10)) if (judged[id] === undefined) (poolIds.get(q.id) ?? poolIds.set(q.id, new Set()).get(q.id)!).add(id)
    })
    results.push({ q, tier: r.vectorKind === 'proxy' ? 'proxy' : 'real', vectorKind: r.vectorKind, place: r.place, per })
    if (flag('pool') && poolIds.get(q.id)?.size) await printPool(db, r, [...poolIds.get(q.id)!], per)
  }

  if (flag('pool')) {
    await db.end()
    return
  }

  // ---- Report ----
  const lines: string[] = []
  const pct = (x: number | null) => (x === null ? '—' : (100 * x).toFixed(0) + '%')
  const f3 = (x: number | null) => (x === null ? '—' : x.toFixed(3))
  for (const tier of ['real', 'proxy', 'all'] as const) {
    const rows = results.filter((r) => tier === 'all' || r.tier === tier)
    if (!rows.length) continue
    lines.push(`\n### Summary — ${tier === 'real' ? 'real query vectors' : tier === 'proxy' ? 'proxy vectors (indicative)' : 'all queries'} (${rows.length} queries)\n`)
    lines.push('| Method | nDCG@10 | P@5 | Junk in visible top 5 | Junk rate | No-match correct | Near-dup widgets | Unjudged in top 10 |')
    lines.push('|---|---|---|---|---|---|---|---|')
    for (const m of METHODS) {
      const s = summarize(rows.map((r) => ({ m: r.per[m.key].m, noMatch: r.q.noMatch })))
      lines.push(`| ${m.label} | ${f3(s.ndcg10)} | ${f3(s.p5)} | ${s.junk5} | ${pct(s.junkRate5)} | ${pct(s.noMatchCorrect)} | ${pct(s.dupRate5)} | ${s.unjudged10} |`)
    }
  }
  lines.push('\n### Per query (nDCG@10 / junk in visible top 5)\n')
  lines.push(`| Query | Vector | Place | ${METHODS.map((m) => m.key).join(' | ')} | Δ nDCG v3−v2 |`)
  lines.push(`|---|---|---|${METHODS.map(() => '---').join('|')}|---|`)
  for (const r of results) {
    const cells = METHODS.map((m) => `${f3(r.per[m.key].m.ndcg10)} / ${r.per[m.key].m.junk5}`)
    const a = r.per.v2.m.ndcg10
    const b = r.per.v3.m.ndcg10
    const delta = a === null || b === null ? '—' : (b - a >= 0 ? '+' : '') + (b - a).toFixed(3)
    lines.push(`| ${r.q.id} ${r.q.query}${r.q.noMatch ? ' ∅' : ''} | ${r.vectorKind} | ${r.place ?? ''} | ${cells.join(' | ')} | ${delta} |`)
  }
  const report = lines.join('\n')
  console.log(report)
  const md = opt('md', '')
  if (md) writeFileSync(md, report + '\n')
  const out = opt('json', '')
  if (out) writeFileSync(out, JSON.stringify(results.map((r) => ({ id: r.q.id, tier: r.tier, per: r.per })), null, 1))
  await db.end()
}

// Applies migration 030 inside BEGIN … ROLLBACK and checks that its functions return the
// same candidates as this harness's SQL (so the eval measures what ships), then times them.
// Local stack only (it creates functions, then rolls everything back).
async function parity(db: Client, queries: Query[], gazetteer: ReturnType<typeof buildGazetteer>, base: RankingConfig) {
  const sql = readFileSync(join(HERE, '..', '..', '..', 'supabase', 'migrations', '030_retrieval_v3.sql'), 'utf8')
  await db.query('begin')
  try {
    await db.query(sql)
    await db.query(sql) // re-runnable
    const timings: number[] = []
    for (const q of queries) {
      if (q.vector.kind === 'proxy') continue
      const r = await resolveQuery(db, q, gazetteer, base)
      if (!r) continue
      if (r.mode === 'chip') {
        if ((q.topics ?? []).length !== 1) continue // merged topics only exist after 031
        const { rows: t } = await db.query(`select id from topics where slug = $1`, [q.topics![0]])
        const started = Date.now()
        const { rows } = await db.query(`select * from topic_contrast_candidates($1, 'voyage-3.5', $2, $3)`, [
          t[0].id, base.params.topic_candidate_count, RETRIEVAL_V3.chip.prototype_weight,
        ])
        timings.push(Date.now() - started)
        const prod = new Map(rows.map((x) => [x.id as string, Number(x.contrast)]))
        const ev = r.candidates.filter((c) => c.tagged || c.inProto)
        const missing = ev.filter((c) => !prod.has(c.item.id)).length
        const maxDiff = Math.max(0, ...ev.filter((c) => prod.has(c.item.id)).map((c) => Math.abs((c.contrast ?? 0) - prod.get(c.item.id)!)))
        console.log(`${q.id} chip: eval ${ev.length} / prod ${rows.length} candidates, ${missing} missing in prod, max |Δcontrast| ${maxDiff.toFixed(4)}`)
      } else {
        const place = detectPlace(normalizePhrase(q.query), gazetteer).place
        const phrase = (q.vector as { phrase: string }).phrase
        const started = Date.now()
        const { rows } = await db.query(`select * from interest_candidates($1, 'voyage-3.5', $2, 0.25, null, $3, $4, $5, 0.5)`, [
          phrase, base.params.topic_candidate_count, place?.type ?? null, place?.id ?? null, lexicalText(r.topicText),
        ])
        timings.push(Date.now() - started)
        const prod = new Set(rows.map((x) => x.id as string))
        const ev = new Set(r.candidates.map((c) => c.item.id))
        const onlyEval = [...ev].filter((id) => !prod.has(id)).length
        const onlyProd = [...prod].filter((id) => !ev.has(id)).length
        console.log(`${q.id} interest: eval ${ev.size} / prod ${prod.size} candidates; only-eval ${onlyEval}, only-prod ${onlyProd} (HNSW vs exact)`)
      }
    }
    timings.sort((a, b) => a - b)
    const p95 = timings[Math.min(timings.length - 1, Math.floor(timings.length * 0.95))]
    console.log(`function latency (client-measured, local): median ${timings[timings.length >> 1]} ms, p95 ${p95} ms, max ${timings[timings.length - 1]} ms`)
  } finally {
    await db.query('rollback')
  }
}

// Grid search over the v3 interest/chip parameters on the real-vector queries. Prints each
// setting's summary and how many queries lose > 0.10 nDCG@10 against v2. Used to pick
// RETRIEVAL_V3; prefer a setting in a flat region over the single best one.
async function sweep(
  db: Client,
  queries: Query[],
  qrels: Qrels,
  gazetteer: ReturnType<typeof buildGazetteer>,
  base: RankingConfig,
  importance: (id: string) => number
) {
  const resolved: { r: Resolved; judged: Grades }[] = []
  for (const q of queries) {
    if (q.vector.kind === 'proxy') continue
    const r = await resolveQuery(db, q, gazetteer, base)
    if (r) resolved.push({ r, judged: byPrefix(qrels.judgments[q.id] ?? {}) })
  }
  const v2 = METHODS[0]
  const baseline = new Map(resolved.map(({ r, judged }) => [r.q.id, queryMetrics(rankFor(r, v2, base, importance).map((i) => i.id), judged)]))
  const which = opt('sweep-part', 'interest')
  const grid: RetrievalParams[] = []
  if (which === 'interest') {
    for (const abs_floor of [0.42, 0.45, 0.48, 0.5])
      for (const relative_margin of [0.08, 0.1, 0.12, 0.15])
        for (const place_abs_floor of [0.3, 0.35, 0.4, abs_floor])
          grid.push({ ...RETRIEVAL_V3, dedup_similarity: OFF, interest: { ...RETRIEVAL_V3.interest, abs_floor, relative_margin, place_abs_floor } })
  } else {
    for (const tagged_min_contrast of [-0.01, 0, 0.02, 0.03])
      for (const untagged_min_contrast of [0.04, 0.06, 0.08])
        for (const tagged_bonus of [0.1, 0.25, 0.4])
          for (const relevance_ceiling of [0.06, 0.08, 0.1])
            grid.push({ ...RETRIEVAL_V3, dedup_similarity: OFF, chip: { ...RETRIEVAL_V3.chip, tagged_min_contrast, untagged_min_contrast, tagged_bonus, relevance_ceiling } })
  }
  const rows = grid.map((retrieval) => {
    const m: Method = { key: 'x', label: 'x', retrieval, chipProto: true }
    const per = resolved
      .filter(({ r }) => (which === 'chip') === (r.mode === 'chip'))
      .map(({ r, judged }) => ({ r, m: queryMetrics(rankFor(r, m, base, importance).map((i) => i.id), judged) }))
    const s = summarize(per.map((x) => ({ m: x.m, noMatch: x.r.q.noMatch })))
    const regress = per.filter((x) => {
      const a = baseline.get(x.r.q.id)!.ndcg10
      return a !== null && x.m.ndcg10 !== null && a - x.m.ndcg10 > 0.1
    })
    return { retrieval, s, regress: regress.map((x) => x.r.q.id) }
  })
  rows.sort((a, b) => b.s.ndcg10 - a.s.ndcg10)
  for (const { retrieval, s, regress } of rows.slice(0, Number(opt('top', '25')))) {
    const params = which === 'interest' ? retrieval.interest : retrieval.chip
    console.log(
      `${JSON.stringify(params).replace(/"/g, '').slice(0, 220)} | nDCG ${s.ndcg10.toFixed(3)} P5 ${s.p5.toFixed(3)} junk ${s.junk5} noMatch ${s.noMatchCorrect?.toFixed(2)} unjudged ${s.unjudged10} | regress ${regress.join(',') || '-'}`
    )
  }
}

async function itemTexts(db: Client, ids: string[]) {
  const { rows } = await db.query(
    `select ci.id, ci.item_type, ci.title, coalesce(l.short_summary, '') head, coalesce(ci.summary, '') summary
     from content_items ci left join legislation l on l.id = ci.legislation_id where ci.id = any($1::uuid[])`,
    [ids]
  )
  return new Map(rows.map((r) => [r.id as string, r]))
}

async function printPool(db: Client, r: Resolved, ids: string[], per: Record<string, { ids: string[] }>) {
  const texts = await itemTexts(db, ids)
  const sim = new Map(r.candidates.map((c) => [c.item.id, c]))
  console.log(`\n## ${r.q.id} "${r.q.query}" [${r.vectorKind}${r.place ? ' ' + r.place : ''}${r.topicText !== normalizePhrase(r.q.query) ? ' topic="' + r.topicText + '"' : ''}]`)
  for (const id of ids) {
    const t = texts.get(id)!
    const c = sim.get(id)
    const where = Object.entries(per).filter(([, v]) => v.ids.slice(0, 10).includes(id)).map(([k, v]) => `${k[0]}${v.ids.indexOf(id) + 1}`).join('')
    const title = String(t.title).replace(BOILERPLATE, '')
    console.log(`${id.slice(0, 8)} ${t.item_type.slice(0, 3)} ${c?.similarity?.toFixed(2)}${c?.contrast != null ? '/' + c.contrast.toFixed(3) : ''}${c?.tagged ? 'T' : ''} [${where}] ${short(title, 105)} | ${short(String(t.head || t.summary), 80)}`)
  }
}

// Proxy queries have no vector until grade-2 items are picked; list lexical matches to judge first
async function printLexicalPool(db: Client, q: Query, gazetteer: ReturnType<typeof buildGazetteer>, judged: Grades) {
  const parse = q.type === 'chip' ? { topicText: q.query } : detectPlace(normalizePhrase(q.query), gazetteer)
  const text = lexicalText(parse.topicText) ?? parse.topicText
  const { rows } = await db.query(
    `with q as (select websearch_to_tsquery('english', $1) a, to_tsquery('english', array_to_string(array(select quote_literal(lexeme) from unnest(to_tsvector('english', $1))), ' | ')) o),
     d as (select ci.id, ci.item_type, ci.title, coalesce(l.short_summary, '') head, coalesce(ci.summary, '') summary,
                  setweight(to_tsvector('english', coalesce(ci.title, '')), 'A') || setweight(to_tsvector('english', coalesce(ci.summary, '')), 'B') tsv
           from content_items ci left join legislation l on l.id = ci.legislation_id where not ci.is_dead)
     select d.*, d.tsv @@ q.a all_words, ts_rank_cd(d.tsv, q.o) rank from d, q where d.tsv @@ q.o
     order by (d.tsv @@ q.a) desc, ts_rank_cd(d.tsv, q.o) desc limit 12`,
    [text]
  )
  console.log(`\n## ${q.id} "${q.query}" [lexical pool, text="${text}"]`)
  for (const t of rows) {
    if (judged[String(t.id).slice(0, 8)] !== undefined) continue
    console.log(`${String(t.id).slice(0, 8)} ${String(t.item_type).slice(0, 3)} ${t.all_words ? 'ALL' : 'some'} ${short(String(t.title).replace(BOILERPLATE, ''), 105)} | ${short(String(t.head || t.summary), 80)}`)
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
