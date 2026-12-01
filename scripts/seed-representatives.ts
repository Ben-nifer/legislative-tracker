// Seeds NY's state and federal representatives (sprint 2026-12 A1, gov-expert-brief §2).
// Reads the two public rosters, keeps New York's current members, and writes:
//   src/lib/ingest/representatives/ny-roster.json        (snapshot the tests run on)
//   supabase/migrations/028_state_federal_representatives.sql
//   supabase/migrations/029_state_federal_sources.sql
//
//   git clone --depth 1 --filter=blob:none --sparse https://github.com/openstates/people.git /tmp/os-people
//   (cd /tmp/os-people && git sparse-checkout set data/ny/legislature)
//   curl -sSfo /tmp/legislators-current.yaml https://raw.githubusercontent.com/unitedstates/congress-legislators/main/legislators-current.yaml
//   npx tsx scripts/seed-representatives.ts --openstates /tmp/os-people/data/ny/legislature \
//     --congress /tmp/legislators-current.yaml [--as-of 2026-12-01] [--openstates-ref <commit>] [--congress-ref <note>]
//
// Re-run on 2027-01-02 (new NY Legislature) and 2027-01-04 (120th Congress), review the
// diff, and apply both migrations (product-owner approval needed for the live DB).
// The rosters are untrusted input: parsed as data only (YAML core schema, so dates
// stay strings), every value escaped in SQL.

import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { CORE_SCHEMA, load } from 'js-yaml'
import {
  KNOWN_VACANCIES,
  isNycZip,
  nycCoverage,
  parseCongressPerson,
  parseOpenStatesPerson,
  sortRoster,
  type CongressPerson,
  type OpenStatesPerson,
  type RosterMember,
} from '../src/lib/ingest/representatives/roster'
import { migration028, migration029, type RosterSnapshot } from '../src/lib/ingest/representatives/sql'

const ROOT = resolve(__dirname, '..')
const SNAPSHOT_PATH = join(ROOT, 'src/lib/ingest/representatives/ny-roster.json')
const MIGRATION_028 = join(ROOT, 'supabase/migrations/028_state_federal_representatives.sql')
const MIGRATION_029 = join(ROOT, 'supabase/migrations/029_state_federal_sources.sql')

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 ? process.argv[i + 1] : undefined
}

function main() {
  const osDir = arg('openstates')
  const congressFile = arg('congress')
  if (!osDir || !congressFile) {
    console.error('Usage: npx tsx scripts/seed-representatives.ts --openstates <data/ny/legislature dir> --congress <legislators-current.yaml> [--as-of YYYY-MM-DD]')
    process.exit(1)
  }
  const asOf = arg('as-of') ?? new Date().toISOString().slice(0, 10)

  const members: RosterMember[] = []
  const nycOfficeDistricts: string[] = []
  for (const file of readdirSync(osDir).filter((f) => f.endsWith('.yml') || f.endsWith('.yaml')).sort()) {
    const person = load(readFileSync(join(osDir, file), 'utf8'), { schema: CORE_SCHEMA }) as OpenStatesPerson & { offices?: { classification?: string; address?: string }[] }
    const m = parseOpenStatesPerson(person, asOf)
    if (!m) continue
    members.push(m)
    // Sanity check against the brief's NYC district list: where is the district office?
    const office = person.offices?.find((o) => o.classification === 'district')?.address ?? ''
    const zip = office.match(/\b(\d{5})(?:-\d{4})?\s*$/)?.[1]
    if (zip && isNycZip(zip)) nycOfficeDistricts.push(`${m.body}:${m.district}`)
  }

  const congress = load(readFileSync(congressFile, 'utf8'), { schema: CORE_SCHEMA }) as CongressPerson[]
  for (const p of congress) {
    const m = parseCongressPerson(p, asOf)
    if (m) members.push(m)
  }

  const slugs = new Set<string>()
  for (const m of members) {
    if (slugs.has(m.slug)) throw new Error(`Duplicate slug ${m.slug}`)
    slugs.add(m.slug)
  }

  const snapshot: RosterSnapshot = {
    asOf,
    sources: {
      openstates: arg('openstates-ref') ?? 'data/ny/legislature',
      congressLegislators: arg('congress-ref') ?? 'legislators-current.yaml',
    },
    members: sortRoster(members),
  }

  writeFileSync(SNAPSHOT_PATH, `${JSON.stringify(snapshot, null, 1)}\n`)
  writeFileSync(MIGRATION_028, migration028(snapshot))
  writeFileSync(MIGRATION_029, migration029(snapshot))

  const count = (body: string) => members.filter((m) => m.body === body).length
  console.log(`As of ${asOf}: U.S. Senate ${count('us-senate')}, U.S. House ${count('us-house')}, NY Senate ${count('ny-senate')}, NY Assembly ${count('ny-assembly')}`)
  for (const r of nycCoverage(members, asOf)) {
    console.log(
      `  NYC ${r.body}: ${r.covered}/${r.districts} districts with exactly one member` +
        (r.vacant.length ? `; vacant ${r.vacant.join(', ')}` : '') +
        (r.unknownVacancies.length ? ` (NOT in KNOWN_VACANCIES: ${r.unknownVacancies.join(', ')})` : '') +
        (r.duplicates.length ? `; DUPLICATES ${r.duplicates.join(', ')}` : '')
    )
  }
  console.log(`  Known vacancies: ${KNOWN_VACANCIES.map((v) => `${v.body}:${v.district}`).join(', ') || 'none'}`)
  console.log(`  State members with an NYC district office: ${nycOfficeDistricts.length} (${nycOfficeDistricts.sort().join(' ')})`)
  console.log(`Wrote ${SNAPSHOT_PATH}\n      ${MIGRATION_028}\n      ${MIGRATION_029}`)
}

main()
