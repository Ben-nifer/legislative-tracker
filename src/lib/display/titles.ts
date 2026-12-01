// Readable titles (sprint 2026-12 B4, gov-expert-brief.md §3).
//
// When an item has no AI headline (`short_summary`), turn its official Legistar
// title into a short, neutral headline built from the bill's own words. Pure:
// no I/O, deterministic, never returns an empty string.
//
// Rules R1–R14 are the brief's, applied in order. Changes to R4 (keep the bill's
// verbs), R6/R7 (resolution phrasing) or the "never drop" list go back to the
// Government Expert; casing and truncation are the UX agent's call.

export interface ReadableTitleOptions {
  /** R13 length cap. Default 100; pass Infinity to see the untruncated headline. */
  maxLength?: number
}

const DEFAULT_MAX = 100
// R14 says "under 12 characters" falls back, but the brief's own example 2
// ("Bus lanes", 9) is a good headline. The floor only catches broken output.
const MIN_LENGTH = 6

// ── R1 ────────────────────────────────────────────────────────────────────────
export function cleanTitle(raw: string): string {
  return raw
    .replace(/[‘’‛]/g, "'")
    .replace(/[“”‟]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.$/, '')
    .trim()
}

// ── R5: proper names Legistar writes in lower case ───────────────────────────
const PROPER_NAMES = [
  'Department of Health and Mental Hygiene',
  'Department of Housing Preservation and Development',
  'Department of Consumer and Worker Protection',
  'Department of Parks and Recreation',
  'Department of Environmental Protection',
  'Department of Homeless Services',
  'Department of Transportation',
  'Department of Sanitation',
  'Department of Education',
  'Department of Buildings',
  'Department of Correction',
  'Taxi and Limousine Commission',
  'Police Department',
  'Fire Department',
  'New York City',
  'City Council',
  'Public Advocate',
  'Borough President',
  'Comptroller',
  'Mayor',
]
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const PROPER_RES = PROPER_NAMES.map((name) => ({ name, re: new RegExp(`\\b${escapeRe(name)}\\b`, 'gi') }))

function properNames(s: string): string {
  let out = s
  for (const { name, re } of PROPER_RES) out = out.replace(re, name)
  return out
}

function capFirst(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s
}

// Acronyms that stay upper case when an all-caps title is sentence-cased
const ACRONYMS = new Set([
  'LLC', 'LP', 'INC', 'II', 'III', 'IV', 'BSA', 'CPC', 'LPC', 'DCAS', 'SBS', 'DYCD', 'NYPL', 'HDFC', 'EDC', 'OTB',
  'NYC', 'NYCHA', 'NYPD', 'FDNY', 'MTA', 'DOE', 'DOT', 'DSNY', 'HPD', 'CCRB', 'ULURP', 'DCP', 'DOB', 'DHS', 'HRA', 'ACS',
  'TLC', 'CUNY', 'SUNY', 'USA', 'LGBTQ', 'LGBTQIA', 'LGBTQIA+', 'COVID', 'COVID-19', 'ADA', 'ICE', 'NY', 'NYS', 'AI',
])

function sentenceIfAllCaps(s: string): string {
  const letters = s.replace(/[^A-Za-z]/g, '')
  if (letters.length < 4 || letters !== letters.toUpperCase()) return s
  const lowered = s
    .split(' ')
    .map((w) => (ACRONYMS.has(w.replace(/[^A-Za-z0-9+-]/g, '')) ? w : w.toLowerCase()))
    .join(' ')
  return capFirst(lowered)
}

// Legistar sometimes stores a whole title in capitals ("RESOLUTION APPROVING
// THE APPOINTMENT BY THE MAYOR OF …"). Title-case it so names read normally.
const SMALL_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'with'])
function fromAllCaps(s: string): string {
  const letters = s.replace(/[^A-Za-z]/g, '')
  if (letters.length < 12 || letters !== letters.toUpperCase()) return s
  return s
    .split(' ')
    .map((w, i) => {
      const bare = w.replace(/[^A-Za-z0-9+-]/g, '')
      if (ACRONYMS.has(bare)) return w
      const lower = w.toLowerCase()
      if (i > 0 && SMALL_WORDS.has(lower)) return lower
      return lower.replace(/(^|[-'(])([a-z])/g, (_, p: string, c: string) => p + c.toUpperCase())
    })
    .join(' ')
}

// ── R3: trailing boilerplate clauses ─────────────────────────────────────────
const NUMBERING_WORDS = new Set([
  'and', 'of', 'such', 'the', 'code', 'charter', 'administrative', 'city', 'new', 'york', 'to', 'in', 'a',
  'section', 'sections', 'subdivision', 'subdivisions', 'paragraph', 'paragraphs', 'subparagraph', 'subparagraphs',
  'clause', 'clauses', 'item', 'items', 'chapter', 'chapters', 'title', 'titles', 'part', 'parts', 'article', 'articles',
  'local', 'law', 'laws', 'number', 'numbers', 'for', 'year',
])

function isOnlyNumbering(s: string): boolean {
  const tokens = s.toLowerCase().split(/[\s,;]+/).filter(Boolean)
  return tokens.length > 0 && tokens.every((t) => NUMBERING_WORDS.has(t) || /\d/.test(t) || /^[a-z]{1,2}(-\d+)?$/.test(t) || (/^\(?[a-z0-9]+\)?$/.test(t) && t.length <= 4))
}

function stripTrailingBoilerplate(s: string): string {
  let out = s
  out = out.replace(/,?\s*and providing for the repeal of such provisions upon the expiration thereof$/i, '')
  out = out.replace(/,?\s*and to amend the official map of the city of new york accordingly$/i, '')
  // "…, and to repeal sections 17-313 and 20-463 of such code" drops; a repeal that
  // says what goes away ("…, relating to bookkeeping requirements") is kept (gov review 1.2)
  const repeal = out.match(/^(.*?),?\s+and to repeal\s+(.+?)(?:,\s*relating to\s+(.+))?$/i)
  if (repeal && isOnlyNumbering(repeal[2])) out = repeal[3] ? `${repeal[1]}, and repealing ${repeal[3]}` : repeal[1]
  return out.trim()
}

// ── R6: resolutions calling on someone ───────────────────────────────────────
const BILL = String.raw`(?:H\.\s?R\.|H\.\s?Res\.|S\.\s?Res\.|S\.|A\.|S|A)\s?\d+[A-Z]?`
const BILLS = `${BILL}(?:\\s*(?:\\/|and|&)\\s*${BILL})*`
const BILLS_RE = new RegExp(`^(${BILLS})`, 'i')

function normalizeActor(actor: string): string {
  const a = actor.trim().replace(/^for\s+/i, '')
  if (/^the (new york )?state (legislature|senate and (the )?(new york state )?assembly)$/i.test(a)) return 'the State Legislature'
  if (/^(the )?united states congress$|^(the )?congress( of the united states)?$|^the u\.?s\.? congress$/i.test(a)) return 'Congress'
  if (/^the president( of the united states)?$/i.test(a)) return 'the President'
  if (/^the governor( of (the state of )?new york( state)?)?$/i.test(a)) return 'the Governor'
  const chamber = a.match(/^the new york state (senate|assembly)$/i)
  if (chamber) return `the State ${capFirst(chamber[1].toLowerCase())}`
  return a.replace(/\bNew York City\b/gi, 'NYC').replace(/\bthe City of New York\b/gi, 'NYC')
}

function joinActors(a: string, b: string): string {
  // "the State Legislature and Governor", "Congress and the President" (brief examples 7, 9)
  return a.startsWith('the ') && b.startsWith('the ') ? `${a} and ${b.slice(4)}` : `${a} and ${b}`
}

interface Ask {
  full: string // with bill numbers
  short: string // R13 step 1: bill numbers dropped
  last?: string // R13 step 2: a bill's name dropped too, keeping its purpose (gov review B5)
}

// "which would require X" reads as "a bill that would require X"
function asBillPurpose(purpose: string): string {
  return purpose.replace(/^(?:which|that) would\b/i, 'that would')
}

// A named bill ("Daniel's Law", "the X Act") followed by its purpose
function namedWithPurpose(verb: string, name: string, nums: string | null, purpose: string): Ask {
  const p = purpose.trim()
  const withNums = nums ? `${verb} ${name} (${nums})` : `${verb} ${name}`
  if (!p) return { full: withNums, short: `${verb} ${name}` }
  return { full: `${withNums}, ${p}`, short: `${verb} ${name}, ${p}`, last: `${verb} a bill ${asBillPurpose(p)}` }
}

// What follows "to pass" / "to sign": "S.1234/A.5678, in relation to X",
// "H.R. 1234, the X Act", "legislation that would X", "S.2345, which would X"
function passObject(verb: string, rest: string): Ask {
  const r = rest.trim().replace(/^,\s*/, '').replace(new RegExp(`^\\((${BILLS})\\)`, 'i'), '$1')
  const relLaw = r.match(/^legislation(?: to amend [^,]+)?,?\s+in relation to\s+(.+)$/i)
  if (relLaw) {
    const t = `${verb} a law on ${relLaw[1]}`
    return { full: t, short: t }
  }
  const lawThatWould = r.match(/^(?:legislation|a bill|a law)\s+(that|which) would\s+(.+)$/i)
  if (lawThatWould) {
    const t = `${verb} a law that would ${lawThatWould[2]}`
    return { full: t, short: t }
  }
  const bills = r.match(BILLS_RE)
  if (bills) {
    const nums = bills[1].trim()
    const tail = r.slice(bills[0].length).replace(/^\s*,?\s*/, '')
    const named = tail.match(/^(the .+? Act(?: of \d{4})?)\b,?\s*(.*)$/)
    if (named) return namedWithPurpose(verb, named[1], nums, named[2])
    const rel = tail.match(/^(?:in relation to|relating to|regarding|concerning)\s+(.+)$/i)
    if (rel) return { full: `${verb} ${nums}: ${rel[1]}`, short: `${verb} a bill on ${rel[1]}` }
    const would = tail.match(/^(?:which|that) would\s+(.+)$/i)
    if (would) return { full: `${verb} ${nums}, which would ${would[1]}`, short: `${verb} a bill that would ${would[1]}` }
    const aka = tail.match(/^also known as (.+?)(?:,\s*(.*))?$/i)
    if (aka) return namedWithPurpose(verb, aka[1], nums, aka[2] ?? '')
    if (/^[a-z]+ing\b/i.test(tail)) return { full: `${verb} ${nums}: ${tail}`, short: `${verb} a bill ${tail}` }
    const toClause = tail.match(/,\s*(to [a-z]+\b.+)$/i)
    if (toClause) return { full: `${verb} ${nums} ${toClause[1]}`, short: `${verb} a bill ${toClause[1]}` }
    if (!tail) return { full: `${verb} ${nums}`, short: `${verb} ${nums}` }
    return { full: `${verb} ${nums}, ${tail}`, short: `${verb} a bill, ${tail}` }
  }
  const namedNoNums = r.match(/^(the .+? Act(?: of \d{4})?),\s*(.+)$/)
  if (namedNoNums) return namedWithPurpose(verb, namedNoNums[1], null, namedNoNums[2])
  return { full: `${verb} ${r}`, short: `${verb} ${r}` }
}

function callingOn(rest: string): Ask | null {
  // Combined ask: "{A} to pass, and {B} to sign, {object}"
  const combined = rest.match(/^(.+?)\s+to ((?:introduce and )?pass),?\s+and\s+(.+?)\s+to sign,?\s+(.+)$/i)
  if (combined) {
    const actors = joinActors(normalizeActor(combined[1]), normalizeActor(combined[3]))
    const obj = passObject(combined[2].toLowerCase(), combined[4])
    return { full: `Calls on ${actors} to ${obj.full}`, short: `Calls on ${actors} to ${obj.short}`, last: obj.last && `Calls on ${actors} to ${obj.last}` }
  }
  const single = rest.match(/^(.+?)\s+to\s+(.+)$/i)
  if (!single) return null
  const actor = normalizeActor(single[1])
  const ask = single[2]
  const verbAsk = ask.match(/^(pass|sign|enact|adopt|approve)\s+(.+)$/i)
  if (verbAsk) {
    const obj = passObject(verbAsk[1].toLowerCase(), verbAsk[2])
    return { full: `Calls on ${actor} to ${obj.full}`, short: `Calls on ${actor} to ${obj.short}`, last: obj.last && `Calls on ${actor} to ${obj.last}` }
  }
  const t = `Calls on ${actor} to ${ask}`
  return { full: t, short: t }
}

// ── R8 / R9: Land Use ────────────────────────────────────────────────────────
const LU_ACTIONS: Record<string, string> = {
  ZM: 'Zoning map change',
  ZR: 'Zoning text change',
  ZS: 'Special permit',
  HA: 'Housing plan for city-owned land',
  HK: 'Landmark designation',
  PP: 'Sale or lease of city property',
  PS: 'Site for a city facility',
  PQ: 'City acquisition of property',
  SW: 'Sidewalk café',
}
const LU_BOROUGHS: Record<string, string> = { M: 'Manhattan', X: 'Bronx', K: 'Brooklyn', Q: 'Queens', R: 'Staten Island', Y: 'Citywide' }

// "C 250268 ZMQ" / "260193HAX" → action + borough
function parseLuCode(code: string): { action: string; borough: string | null } {
  const m = code.replace(/\s+/g, '').match(/^[A-Z]{0,3}\d{6,10}([A-Z]{2})([A-Z])$/i)
  if (!m) return { action: 'Land use application', borough: null }
  return { action: LU_ACTIONS[m[1].toUpperCase()] ?? 'Land use application', borough: LU_BOROUGHS[m[2].toUpperCase()] ?? null }
}

// The last parenthetical before "submitted by" that's a name, not a reference
// number like "(DL 547, LP 2692)" or "(L.U. No. 201)"
function luName(segment: string): string | null {
  const groups = [...segment.matchAll(/\(([^()]+)\)/g)].map((g) => g[1].trim())
  const names = groups.filter((g) => !/^(L\.?\s?U\.?\s|DL\b|LP\b|CEQR\b|ULURP\b)/i.test(g) && !/^[A-Z]{1,3}\s?\d+(,\s*[A-Z]{1,3}\s?\d+)*$/.test(g))
  return names.length ? names[names.length - 1] : null
}

function withPlace(prefix: string, name: string, suffix: string, max: number): string {
  const full = `${prefix}${name}${suffix}`
  if (full.length <= max) return full
  // Keep the action and the borough (never drop the named place: cut the name, not the borough)
  const room = max - prefix.length - suffix.length - 1
  return room > 8 ? `${prefix}${cutAtWord(name, room)}…${suffix}` : cutAtWord(full, max - 1) + '…'
}

function landUseApplication(t: string, max: number): string | null {
  const m = t.match(/^application\s+(?:number|nos?\.?)\s+([A-Z]{1,3}\s?\d{6,10}\s?[A-Z]{3})\b(.*)$/i)
  if (!m) return null
  const { action, borough } = parseLuCode(m[1])
  const beforeSubmitted = m[2].split(/\b(?:submitted by|pursuant to)\b/i)[0]
  const name = luName(beforeSubmitted)
  if (name) return withPlace(`${action}: `, name, borough ? ` (${borough})` : '', max)
  const district = t.match(/\bCouncil District (\d+)/i)
  return `${action}${borough ? ` (${borough})` : ''}${district ? `, Council District ${district[1]}` : ''}`
}

function landUseDecision(t: string, max: number): string | null {
  const m = t.match(
    /^resolution\s+(approving with modifications|approving|disapproving)\s+the decision of the city planning commission on\s+(?:ULURP\s+)?(?:application\s+)?(?:Nos?\.?\s*)?([A-Z]\s?\d{6}\s?[A-Z]{3})\b(.*)$/i
  )
  if (!m) return null
  const verb = { 'approving with modifications': 'Approves with changes', approving: 'Approves', disapproving: 'Disapproves' }[m[1].toLowerCase()]!
  const code = m[2].replace(/\s+/g, ' ').trim()
  const { borough } = parseLuCode(code)
  const name = luName(m[3]) ?? code
  return withPlace(`${verb} the City Planning decision on `, name, borough ? ` (${borough})` : '', max)
}

// ── R11: street co-namings ───────────────────────────────────────────────────
function coNaming(t: string): string | null {
  const many = t.match(/^a local law in relation to the (?:co-)?naming of ([\w-]+) thoroughfares and public places,\s*(.+?),\s*borough of/i)
  if (many) return `Street co-namings: ${many[1]} streets and places, including ${many[2]}`
  const one = t.match(/^a local law in relation to the (?:co-)?naming of (?:a thoroughfare(?: and public place)?(?: in the borough of [\w ]+)?,?\s*)?(.+?),\s*borough of (?:the )?([A-Za-z ]+?)(?:,|$)/i)
  if (one) return `Street co-naming: ${one[1]} (${one[2].trim()})`
  return null
}

// ── R7 / R12: other resolutions ──────────────────────────────────────────────
function otherResolution(t: string): string | null {
  if (/^resolution approving the new designation and changes in the designation of certain organizations to receive funding in the expense budget/i.test(t)) {
    return 'Changes to Council funding for community groups (Expense Budget)'
  }
  const exemption = t.match(/^resolution approving an exemption from real property taxes for (?:property located at )?(.+?)(?:,?\s+pursuant to\b.*)?$/i)
  if (exemption) {
    const place = exemption[1].match(/^(.+?),\s*(?:Borough of\s+)?(Manhattan|(?:the )?Bronx|Brooklyn|Queens|Staten Island)$/i)
    return place ? `Property tax exemption: ${place[1]} (${capFirst(place[2].replace(/^the /i, ''))})` : `Property tax exemption: ${exemption[1]}`
  }
  const tax = t.match(/^resolution approving (?:a|an) (?:real property )?tax exemption for\s+(.+?)(?:\s+pursuant to\b.*)?$/i)
  if (tax) return `Property tax exemption: ${tax[1]}`
  const appt = t.match(/^resolution approving the (?:re-?)?(?:appointment|nomination)(?: by [^,]+?)? of (.+?) as (?:a )?member of (?:the )?(.+?)(?:,.*|\s+pursuant to\b.*)?$/i)
  if (appt) return `Approves ${appt[1]} for the ${appt[2]}`
  const role = t.match(/^resolution approving the (?:re-?)?(?:appointment|nomination|designation)(?: by [^,]+?)? of (.+?) as (?:the )?(.+?)(?:,.*|\s+pursuant to\b.*)?$/i)
  if (role) return `Approves ${role[1]} as ${role[2]}`
  const annual = t.match(/^resolution designating (.+?) annually as (.+?)(?: in the City of New York| in New York City)?$/i)
  if (annual) return `Names ${annual[1]} each year ${annual[2]} in NYC`
  const verb = t.match(/^resolution (in support of|condemning|recognizing|declaring|honoring|commemorating|mourning)\s+(.+)$/i)
  if (verb) {
    const v = {
      'in support of': 'Supports',
      condemning: 'Condemns',
      recognizing: 'Recognizes',
      declaring: 'Declares',
      honoring: 'Honors',
      commemorating: 'Commemorates',
      mourning: 'Mourns',
    }[verb[1].toLowerCase()]!
    return `${v} ${verb[2]}`
  }
  return null
}

// ── R13 ──────────────────────────────────────────────────────────────────────
function cutAtWord(s: string, max: number): string {
  if (s.length <= max) return s
  const cut = s.slice(0, max)
  const space = cut.lastIndexOf(' ')
  return (space > max * 0.5 ? cut.slice(0, space) : cut).replace(/[\s,;:–-]+$/, '')
}

// Words that carry meaning a headline must keep (brief §3 "never drop" 3)
const LIMITS = /\b(not|except|prohibit\w*|limit\w*|temporar\w*|pilot)\b/i

function fitLength(candidates: string[], max: number, dropClauses = true): string {
  for (const c of candidates) if (c.length <= max) return c
  let s = candidates[candidates.length - 1]
  // Drop trailing qualifiers after the last comma, unless they carry a limit
  while (dropClauses && s.length > max) {
    const i = s.lastIndexOf(', ')
    if (i < 40) break
    const tail = s.slice(i + 2)
    if (LIMITS.test(tail)) break
    s = s.slice(0, i)
  }
  return s.length <= max ? s : cutAtWord(s, max - 1) + '…'
}

// ── Entry point ──────────────────────────────────────────────────────────────
export function readableTitle(title: string, itemType?: string | null, opts: ReadableTitleOptions = {}): string {
  void itemType // reserved: hearings and projects share these patterns today
  const max = opts.maxLength ?? DEFAULT_MAX
  const base = cleanTitle(title ?? '')
  if (!base) return (title ?? '').trim() || 'Untitled'

  const result = transform(fromAllCaps(base), max)
  if (!result || result.length < MIN_LENGTH) return base
  return result
}

function transform(t: string, max: number): string | null {
  // R10: oversight hearings
  const oversight = t.match(/^oversight\s*[-–—:]\s*(.+)$/i)
  if (oversight) return fitLength([`Hearing: ${sentenceIfAllCaps(oversight[1].trim())}`], max)

  // R8 / R9
  const lu = landUseApplication(t, max) ?? landUseDecision(t, max)
  if (lu) return lu

  // R11 before R2 (co-namings are Local Laws)
  const named = coNaming(t)
  if (named) return fitLength([named], max)

  // R2 + R3 + R4 + R5: Local Laws
  if (/^a local law\b/i.test(t)) {
    const m = t.match(/^a local law\b.*?,?\s*in relation to\s+(.+)$/i)
    if (!m) return null
    const subject = stripTrailingBoilerplate(m[1])
    return fitLength([capFirst(properNames(subject))], max)
  }

  // R6: "Resolution calling on/upon …"
  const calling = t.match(/^resolution\s+calling\s+(?:on|upon)\s+(.+)$/i)
  if (calling) {
    const ask = callingOn(stripTrailingBoilerplate(calling[1]))
    if (!ask) return null
    // With a `last` candidate, cut it rather than drop its purpose clause (gov review B5)
    const candidates = [ask.full, ask.short, ask.last].filter((c): c is string => !!c).map((c) => properNames(c))
    return fitLength(candidates, max, !ask.last)
  }

  // R7 / R12
  if (/^resolution\b/i.test(t)) {
    const r = otherResolution(t)
    return r ? fitLength([properNames(r)], max) : null
  }
  return null
}
