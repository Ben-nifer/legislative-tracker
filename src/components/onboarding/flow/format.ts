// "Council Member · Council District 39", "State Senator · State Senate District 26",
// "U.S. Senator", "Mayor" (S3 cards; district labels per gov-expert-brief §2.1).
// Shared by the server page and the client flow.
const DISTRICT_PREFIX: Record<string, string> = {
  'U.S. Representative': 'Congressional District',
  'State Senator': 'State Senate District',
  'Assembly Member': 'Assembly District',
}

export function officeLine(title: string | null | undefined, district: string | number | null): string {
  const office = title || 'Council Member'
  if (district == null || district === '') return office
  return `${office} · ${DISTRICT_PREFIX[office] ?? 'Council District'} ${district}`
}
