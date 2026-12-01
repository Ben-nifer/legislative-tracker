import LegislationCard, { type LegislationCardData } from '@/components/legislation/LegislationCard'

// Static cards for the gallery (no DB). Titles follow real Legistar patterns.
const base = {
  type: 'introduction',
  intro_date: '2026-10-02',
  last_action_date: '2026-11-14',
  official_summary: null,
  primary_sponsor: 'Ana Rivera',
  primary_sponsor_slug: null,
}

const CARDS: LegislationCardData[] = [
  {
    ...base,
    id: 'f1',
    slug: 'int-0101-2026',
    file_number: 'Int 0101-2026',
    status: 'Committee',
    title: 'A Local Law to amend the administrative code of the city of New York, in relation to requiring the department of sanitation to provide curbside composting to all residential buildings',
    short_summary: 'Curbside composting for every residential building',
    ai_summary: 'Requires the Department of Sanitation to collect food and yard waste from every residential building, on the same schedule as recycling.',
    stats: { support_count: 128, oppose_count: 14, neutral_count: 9, watching_count: 40, comment_count: 22, bookmark_count: 18 },
  },
  {
    ...base,
    id: 'f2',
    slug: 'int-0102-2026',
    file_number: 'Int 0102-2026',
    status: 'Hearing Scheduled',
    title: 'A Local Law to amend the administrative code of the city of New York, in relation to prohibiting the sale of uncertified lithium-ion batteries, and to repeal subdivision c of section 20-612 of such code',
    short_summary: null,
    ai_summary: null,
    stats: { support_count: 4, oppose_count: 1, neutral_count: 0, watching_count: 2, comment_count: 0, bookmark_count: 1 },
  },
  {
    ...base,
    id: 'f3',
    slug: 'res-0103-2026',
    type: 'resolution',
    file_number: 'Res 0103-2026',
    status: 'Adopted',
    title: 'Resolution calling on the New York State Legislature to pass, and the Governor to sign, S.1234/A.5678, in relation to extending the statute of limitations for wage theft claims',
    short_summary: null,
    ai_summary: 'Asks the state to give workers more time to bring wage theft claims.',
    stats: null,
  },
]

export function DevCards() {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {CARDS.map((c, i) => (
        <LegislationCard key={c.id} legislation={c} initialFollowing={i === 0} />
      ))}
    </div>
  )
}
