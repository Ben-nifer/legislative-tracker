// Party as one noun, the first-listed ballot line (gov-expert-brief §2.2). Display only:
// party is never a ranking input. Stored values vary by source ("Democratic",
// "Democrat", "Republican/Conservative"), so every card runs them through here.

const PARTY_NOUNS: Record<string, string> = {
  democratic: 'Democrat',
  democrat: 'Democrat',
  republican: 'Republican',
  'working families': 'Working Families',
  conservative: 'Conservative',
  independent: 'Independent',
  independence: 'Independence',
}

export function partyLabel(raw: string | null | undefined): string | null {
  const first = raw?.split('/')[0]?.trim()
  if (!first) return null
  return PARTY_NOUNS[first.toLowerCase()] ?? first
}
