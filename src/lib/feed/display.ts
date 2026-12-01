// How a content item reads on a card (onboarding spec v1.2 §6.1): "Type · status",
// the title, and an optional context label. Labels describe the item, never the
// viewer (recommendations plan §6.6). No stance or engagement controls.

const DAY_MS = 86_400_000

const TYPE_LABELS: Record<string, string> = {
  bill: 'Bill',
  resolution: 'Resolution',
  hearing: 'Hearing',
  project: 'Project',
  budget_item: 'Budget item',
  announcement: 'Agency notice',
  news: 'News',
}

// Stage labels depend on the level (Government Expert brief §1.6): "Awaiting the
// Mayor" is only true of NYC, and a resolution is adopted, never enacted.
export type Level = 'federal' | 'state' | 'city' | 'neighborhood'

// Set by state/federal adapters in content_items.metadata (brief §1.6)
export interface StageMeta {
  chambersPassed?: string[] // 'senate' | 'assembly' | 'house'
  atExecutive?: boolean
}

const COMMON_STAGE_LABELS: Record<string, string> = {
  introduced: 'Introduced',
  in_committee: 'In committee',
  passed_committee: 'Headed to a full vote',
  vetoed: 'Vetoed',
  dead: 'Closed',
}

const HEARING_LABELS: Record<'nyc' | 'state' | 'federal', string> = {
  nyc: 'Hearing scheduled',
  state: 'Committee vote scheduled',
  federal: 'Committee meeting scheduled',
}

const levelGroup = (level: string | null | undefined): 'nyc' | 'state' | 'federal' =>
  level === 'state' ? 'state' : level === 'federal' ? 'federal' : 'nyc'

const CHAMBER_NAMES: Record<string, string> = { senate: 'the Senate', assembly: 'the Assembly', house: 'the House' }

// "Passed the Senate" / "Passed both houses" / "Passed Congress"; null when no chamber is known
function passedChambers(group: 'state' | 'federal', meta: StageMeta | undefined): string | null {
  const chambers = [...new Set(meta?.chambersPassed ?? [])].filter((c) => CHAMBER_NAMES[c])
  if (chambers.length >= 2) return group === 'federal' ? 'Passed Congress' : 'Passed both houses'
  if (chambers.length === 1) return `Passed ${CHAMBER_NAMES[chambers[0]]}`
  return null
}

function passedChamberLabel(group: 'nyc' | 'state' | 'federal', meta: StageMeta | undefined): string {
  if (group === 'nyc') return 'Awaiting the Mayor'
  if (meta?.atExecutive) return group === 'federal' ? 'Awaiting the President' : 'Awaiting the Governor'
  return passedChambers(group, meta) ?? 'Passed a full vote'
}

export function typeLabel(itemType: string): string {
  return TYPE_LABELS[itemType] ?? 'Item'
}

export function statusLabel(
  stage: string | null,
  itemType: string,
  level: string | null = 'city',
  meta?: StageMeta
): string {
  if (itemType === 'hearing') return stage === 'hearing_scheduled' ? 'Upcoming' : 'Held'
  const group = levelGroup(level)
  switch (stage) {
    case 'hearing_scheduled':
      return HEARING_LABELS[group]
    case 'passed_chamber':
      return passedChamberLabel(group, meta)
    case 'enacted':
      if (itemType === 'resolution') return 'Adopted'
      return group === 'nyc' ? 'Enacted' : 'Became law'
    default:
      return (stage && COMMON_STAGE_LABELS[stage]) ?? 'Update'
  }
}

function nyDate(iso: string, opts: Intl.DateTimeFormatOptions) {
  return new Date(iso).toLocaleDateString('en-US', { timeZone: 'America/New_York', ...opts })
}

// "Hearing Thursday" within a week, "Hearing Dec 4" after; otherwise a stage milestone
export function contextLabel(
  item: { itemType: string; stage: string | null; nextEventAt: string | null; jurisdictionLevel?: string | null },
  now: Date,
  meta?: StageMeta
): string | null {
  if (item.nextEventAt) {
    const days = (new Date(item.nextEventAt).getTime() - now.getTime()) / DAY_MS
    const sameDay = nyDate(item.nextEventAt, { dateStyle: 'short' }) === nyDate(now.toISOString(), { dateStyle: 'short' })
    if (sameDay) return 'Hearing today'
    if (days >= 0 && days <= 6) return `Hearing ${nyDate(item.nextEventAt, { weekday: 'long' })}`
    if (days > 6) return `Hearing ${nyDate(item.nextEventAt, { month: 'short', day: 'numeric' })}`
  }
  if (item.stage === 'passed_committee') return 'Passed committee'
  if (item.stage === 'passed_chamber') {
    const group = levelGroup(item.jurisdictionLevel)
    return group === 'nyc' ? 'Passed the Council' : (passedChambers(group, meta) ?? 'Passed a full vote')
  }
  return null
}

export function itemHref(item: { legislationSlug: string | null; url: string }): string {
  return item.legislationSlug ? `/legislation/${item.legislationSlug}` : item.url
}
