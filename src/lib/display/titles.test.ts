import { describe, expect, it } from 'vitest'
import { cleanTitle, readableTitle } from './titles'

const full = { maxLength: Infinity }

// gov-expert-brief.md §3.2, verbatim (before → after), checked untruncated
const BRIEF: [string, string][] = [
  [
    'A Local Law to amend the administrative code of the city of New York, in relation to requiring the department of sanitation to provide curbside composting to all residential buildings',
    'Requiring the Department of Sanitation to provide curbside composting to all residential buildings',
  ],
  ['A Local Law to amend the administrative code, in relation to bus lanes', 'Bus lanes'],
  ['A Local Law in relation to a study on the feasibility of expanding public restrooms in parks', 'A study on the feasibility of expanding public restrooms in parks'],
  [
    'A Local Law to amend the New York city charter and the administrative code of the city of New York, in relation to establishing an office of nightlife',
    'Establishing an office of nightlife',
  ],
  [
    'A Local Law to amend the administrative code of the city of New York, in relation to prohibiting the sale of uncertified lithium-ion batteries, and to repeal subdivision c of section 20-612 of such code',
    'Prohibiting the sale of uncertified lithium-ion batteries',
  ],
  [
    'A Local Law to amend the administrative code of the city of New York, in relation to a temporary pilot program for curbside trash containers, and providing for the repeal of such provisions upon the expiration thereof',
    'A temporary pilot program for curbside trash containers',
  ],
  [
    'Resolution calling on the New York State Legislature to pass, and the Governor to sign, S.1234/A.5678, in relation to extending the statute of limitations for wage theft claims',
    'Calls on the State Legislature and Governor to pass S.1234/A.5678: extending the statute of limitations for wage theft claims',
  ],
  [
    'Resolution calling upon the Governor to sign S.2345, which would require the MTA to publish subway elevator outage data',
    'Calls on the Governor to sign S.2345, which would require the MTA to publish subway elevator outage data',
  ],
  [
    'Resolution calling on the United States Congress to pass, and the President to sign, H.R. 1234, the Fair Housing Improvement Act',
    'Calls on Congress and the President to pass the Fair Housing Improvement Act (H.R. 1234)',
  ],
  [
    'Resolution calling on the New York City Department of Education to offer free menstrual products in all middle schools',
    'Calls on the NYC Department of Education to offer free menstrual products in all middle schools',
  ],
  ['Resolution in support of the designation of the Fulton Fish Market as a historic district', 'Supports the designation of the Fulton Fish Market as a historic district'],
  ['Resolution designating May 5 annually as Haitian Flag Day in the City of New York', 'Names May 5 each year Haitian Flag Day in NYC'],
  [
    'Application number C 250268 ZMQ (63-12 Broadway Rezoning) submitted by Broadway Realty LLC pursuant to Sections 197-c and 201 of the New York City Charter for an amendment of the Zoning Map, Section No. 9d, Borough of Queens, Community District 2, Council District 26',
    'Zoning map change: 63-12 Broadway Rezoning (Queens)',
  ],
  [
    'Application number C 260193 HAX (110 East 138th Street/63 Exterior Street) submitted by the Department of Housing Preservation and Development pursuant to Article 16 of the General Municipal Law',
    'Housing plan for city-owned land: 110 East 138th Street/63 Exterior Street (Bronx)',
  ],
  [
    'Application No. N 260209 HKK (DL 547, LP 2692) (Beverley Square West Historic District) submitted by the Landmarks Preservation Commission pursuant to Section 3020 of the New York City Charter',
    'Landmark designation: Beverley Square West Historic District (Brooklyn)',
  ],
  ['Resolution disapproving the decision of the City Planning Commission on ULURP No. C 250311 ZSK (L.U. No. 201)', 'Disapproves the City Planning decision on C 250311 ZSK (Brooklyn)'],
  ["Oversight - Addressing New York City's Aging Homeless Population.", "Hearing: Addressing New York City's Aging Homeless Population"],
  [
    'A Local Law in relation to the naming of 12 thoroughfares and public places, Celia Cruz Way, Borough of the Bronx, and to amend the official map of the city of New York accordingly',
    'Street co-namings: 12 streets and places, including Celia Cruz Way',
  ],
  [
    'Resolution approving the new designation and changes in the designation of certain organizations to receive funding in the Expense Budget',
    'Changes to Council funding for community groups (Expense Budget)',
  ],
]

describe('readableTitle: the brief’s 19 examples (§3.2)', () => {
  it.each(BRIEF)('%s', (before, after) => {
    expect(readableTitle(before, null, full)).toBe(after)
  })
})

describe('readableTitle: more real-style Legistar titles', () => {
  it.each([
    // Land Use: special permit, Manhattan, with a long LLC name in the detail
    [
      'Application number C 260212 ZSM (West 47th Street Rezoning) submitted by 47th Street Owner LLC pursuant to Sections 197-c and 201 of the New York City Charter for the grant of a special permit',
      'Special permit: West 47th Street Rezoning (Manhattan)',
    ],
    // Land Use: no parenthetical name → borough + council district
    [
      'Application number N 250123 ZRY submitted by the Department of City Planning pursuant to Section 201 of the New York City Charter, Council District 3',
      'Zoning text change (Citywide), Council District 3',
    ],
    // Land Use: unknown action code falls back to the generic action
    ['Application number C 250999 PCK (Brooklyn Library Site) submitted by the Department of Citywide Administrative Services', 'Land use application: Brooklyn Library Site (Brooklyn)'],
    // Land Use decision: direction is kept
    [
      'Resolution approving with modifications the decision of the City Planning Commission on ULURP No. C 240310 ZMK (Gowanus Neighborhood Rezoning), Borough of Brooklyn',
      'Approves with changes the City Planning decision on Gowanus Neighborhood Rezoning (Brooklyn)',
    ],
    ['Resolution approving the decision of the City Planning Commission on Application No. N 250200 ZRQ (L.U. No. 88)', 'Approves the City Planning decision on N 250200 ZRQ (Queens)'],
    // Single street co-naming
    ['A Local Law in relation to the co-naming of Biggie Smalls Way, Borough of Brooklyn', 'Street co-naming: Biggie Smalls Way (Brooklyn)'],
    // Charter amendment, repeal that IS the subject is kept
    ['A Local Law to amend the New York city charter, in relation to repealing the office of the inspector general', 'Repealing the office of the inspector general'],
    // Proper names and negation kept
    [
      'A Local Law to amend the administrative code of the city of New York, in relation to prohibiting the police department from using facial recognition technology except with a warrant',
      'Prohibiting the Police Department from using facial recognition technology except with a warrant',
    ],
    // Building code
    ['A Local Law to amend the New York city building code, in relation to requiring sprinklers in all new residential buildings', 'Requiring sprinklers in all new residential buildings'],
    // Resolution, calling on with "legislation that would"
    [
      'Resolution calling on the New York State Senate and Assembly to pass legislation that would expand the Earned Income Tax Credit',
      'Calls on the State Legislature to pass a law that would expand the Earned Income Tax Credit',
    ],
    // Appointment
    ['Resolution approving the appointment of Jane Doe as a member of the New York City Civilian Complaint Review Board', 'Approves Jane Doe for the New York City Civilian Complaint Review Board'],
    // Condemning / recognizing / declaring
    ['Resolution condemning the rise in antisemitic hate crimes in New York City', 'Condemns the rise in antisemitic hate crimes in New York City'],
    ['Resolution recognizing the contributions of home health aides', 'Recognizes the contributions of home health aides'],
    ['Resolution declaring a climate emergency', 'Declares a climate emergency'],
    // Tax exemption
    ['Resolution approving a tax exemption for Sky View Parc Apartments pursuant to Section 577 of the Private Housing Finance Law', 'Property tax exemption: Sky View Parc Apartments'],
    // Oversight in all caps → sentence case
    ['Oversight - NYCHA HEAT AND HOT WATER OUTAGES', 'Hearing: NYCHA heat and hot water outages'],
  ])('%s', (before, after) => {
    expect(readableTitle(before, null, full)).toBe(after)
  })
})

// Real titles from the local stack's `legislation` / `content_items` (no AI headline)
describe('readableTitle: real Legistar titles without an AI headline', () => {
  it.each([
    [
      'A Local Law to amend the New York city charter, in relation to a fair housing plan, and to repeal local law number 133 for the year 2018, relating to affordable housing plans',
      'A fair housing plan, and repealing affordable housing plans',
    ],
    [
      'A Local Law to amend the administrative code of the city of New York, in relation to vendor display and storage of goods, and to repeal sections 17-313 and 20-463 of such code, relating to bookkeeping requirements for vendors',
      'Vendor display and storage of goods, and repealing bookkeeping requirements for vendors',
    ],
    [
      'Resolution calling on the New York State Legislature to pass, and the Governor to sign, (S.3670/A.4617), also known as Daniel’s Law, to establish statewide emergency crisis response councils',
      "Calls on the State Legislature and Governor to pass Daniel's Law (S.3670/A.4617), to establish statewide emergency crisis response councils",
    ],
    [
      'Resolution calling upon the New York State Legislature to pass, and the Governor to sign, S.6814, requiring teachers colleges to incorporate a course of instruction in mental health',
      'Calls on the State Legislature and Governor to pass S.6814: requiring teachers colleges to incorporate a course of instruction in mental health',
    ],
    [
      'Resolution calling on the United States Congress to pass and the president to sign the Communities Before Tourism Act, which would require the Federal Aviation Administration and National Park Service to consult with communities',
      'Calls on Congress and the President to pass the Communities Before Tourism Act, which would require the Federal Aviation Administration and National Park Service to consult with communities',
    ],
    ['RESOLUTION APPROVING THE APPOINTMENT BY THE MAYOR OF DAVE CHOKSHI AS A MEMBER OF THE NEW YORK CITY BOARD OF HEALTH.', 'Approves Dave Chokshi for the New York City Board of Health'],
    ['RESOLUTION APPROVING THE APPOINTMENT BY THE MAYOR OF JOHN MANGIN AS THE CHAIR OF THE NEW YORK CITY BOARD OF STANDARDS AND APPEALS.', 'Approves John Mangin as Chair of the New York City Board of Standards and Appeals'],
    [
      'Resolution approving an exemption from real property taxes for property located at Block 471, Lot 1, Brooklyn, pursuant to Section 577 of the Private Housing Finance Law (Preconsidered L.U. No. 147)',
      'Property tax exemption: Block 471, Lot 1 (Brooklyn)',
    ],
    [
      'Application number D 2650082809 SWQ (Cozy Corner) pursuant to Section 19-160.2 of the Administrative Code of the City of New York, for a revocable consent to establish, maintain, and operate a sidewalk café located at 60-01 70th Avenue, Ridgewood, NY 11385, Borough of Queens',
      'Sidewalk café: Cozy Corner (Queens)',
    ],
    [
      'Application number HPD 260001 PPX (351 Powers Avenue) submitted by the NYC Department of Housing Preservation and Development, pursuant to Section 197-e of the New York City Charter, for the disposition of one city-owned property',
      'Sale or lease of city property: 351 Powers Avenue (Bronx)',
    ],
    [
      'Application number G 260005 XAM (East Harlem/El Barrio Article XI Amendment) submitted by the New York City Department of Housing Preservation and Development (HPD) requesting an amendment to Council Resolution 946',
      'Land use application: East Harlem/El Barrio Article XI Amendment (Manhattan)',
    ],
  ])('%s', (before, after) => {
    expect(readableTitle(before, null, full)).toBe(after)
  })
})

describe('readableTitle: length (R13) and fallbacks (R14)', () => {
  it('caps headlines at 100 characters by default', () => {
    for (const [before] of BRIEF) expect(readableTitle(before).length).toBeLessThanOrEqual(100)
  })

  it('drops bill numbers first when a call-on resolution is too long', () => {
    expect(readableTitle(BRIEF[6][0])).toBe('Calls on the State Legislature and Governor to pass a bill on extending the statute of limitations…')
    expect(readableTitle(BRIEF[6][0])).toContain('the State Legislature and Governor') // who is asked to act is never dropped
  })

  it('keeps the borough when a Land Use name is cut', () => {
    const t = readableTitle(
      'Application number C 250268 ZMQ (A Very Long Rezoning Name That Goes On And On For The Whole Waterfront Block Between Two Avenues) submitted by Someone LLC'
    )
    expect(t.length).toBeLessThanOrEqual(100)
    expect(t.startsWith('Zoning map change: ')).toBe(true)
    expect(t.endsWith('… (Queens)')).toBe(true)
  })

  it('falls back to the cleaned original title when no rule matches', () => {
    expect(readableTitle('  Mayor’s   Management Report, Fiscal 2026. ')).toBe("Mayor's Management Report, Fiscal 2026")
    expect(readableTitle('Resolution concerning a business improvement district')).toBe('Resolution concerning a business improvement district')
  })

  it('never returns an empty string', () => {
    expect(readableTitle('')).toBe('Untitled')
    expect(readableTitle('   ')).toBe('Untitled')
    expect(readableTitle('A Local Law')).toBe('A Local Law')
  })

  it('never adds evaluative words (brief §6)', () => {
    const banned = /\b(fixes|stops|slashes|cracks down|protects|finally|radical|common-sense|dangerous|historic)\b/i
    for (const [before] of BRIEF) {
      const after = readableTitle(before)
      if (banned.test(after)) expect(before).toMatch(banned) // only when the bill itself says it
    }
  })
})

// Government Expert review (gov-expert-review.md B5, 1.2, 1.6, 1.9, 1.11)
describe('readableTitle: Government Expert review changes', () => {
  const DANIEL =
    'Resolution calling on the New York State Legislature to pass, and the Governor to sign, (S.3670/A.4617), also known as Daniel’s Law, to establish statewide emergency crisis response councils'
  const TOURISM =
    'Resolution calling on the United States Congress to pass and the president to sign the Communities Before Tourism Act, which would require the Federal Aviation Administration and National Park Service to consult with communities'

  it('B5: a bill nickname never replaces its purpose when space runs out', () => {
    expect(readableTitle(DANIEL)).toBe('Calls on the State Legislature and Governor to pass a bill to establish statewide emergency crisis…')
  })

  it('B5: a named Act followed by "which would" keeps the purpose', () => {
    const t = readableTitle(TOURISM)
    expect(t.length).toBeLessThanOrEqual(100)
    expect(t.startsWith('Calls on Congress and the President to pass a bill that would require the Federal Aviation')).toBe(true)
  })

  it('B5: a named Act with bill numbers and a purpose tries name+numbers, then name, then "a bill"', () => {
    const title = 'Resolution calling on the United States Congress to pass, and the President to sign, H.R. 1234, the Fair Housing Improvement Act, which would expand'
    expect(readableTitle(title, null, full)).toBe('Calls on Congress and the President to pass the Fair Housing Improvement Act (H.R. 1234), which would expand')
    expect(readableTitle(title)).toBe('Calls on Congress and the President to pass the Fair Housing Improvement Act, which would expand')
  })

  it('1.2: repeals that are only section numbers still drop', () => {
    expect(readableTitle('A Local Law to amend the administrative code of the city of New York, in relation to sidewalk sheds, and to repeal section 28-302.1 of such code')).toBe('Sidewalk sheds')
  })

  it('1.9: the borough goes in parentheses, like other Land Use headlines', () => {
    expect(readableTitle('Resolution approving an exemption from real property taxes for property located at Block 2571, Lot 1, Borough of the Bronx, pursuant to Section 577 of the Private Housing Finance Law')).toBe(
      'Property tax exemption: Block 2571, Lot 1 (Bronx)'
    )
  })

  it.each([
    ['Resolution honoring the life of a beloved teacher', 'Honors the life of a beloved teacher'],
    ['Resolution commemorating the 100th anniversary of the Holland Tunnel', 'Commemorates the 100th anniversary of the Holland Tunnel'],
    ['Resolution mourning the loss of former Council Member Jane Doe', 'Mourns the loss of former Council Member Jane Doe'],
  ])('1.11: %s', (before, after) => {
    expect(readableTitle(before)).toBe(after)
  })

  it('1.6: all-caps titles keep suffixes and agency initials, and "US" is a word', () => {
    expect(readableTitle('RESOLUTION APPROVING THE APPOINTMENT BY THE MAYOR OF JOHN SMITH III AS A MEMBER OF THE BSA.')).toBe('Approves John Smith III for the BSA')
    expect(readableTitle('RESOLUTION APPROVING A TAX EXEMPTION FOR MAIN STREET HDFC LLC')).toBe('Property tax exemption: Main Street HDFC LLC')
    expect(readableTitle('OVERSIGHT - WHAT DCAS AND SBS TELL US ABOUT CITY CONTRACTS')).toBe('Hearing: What DCAS and SBS Tell Us About City Contracts')
  })
})

describe('cleanTitle (R1)', () => {
  it('trims, collapses spaces, straightens quotes, drops a trailing period', () => {
    expect(cleanTitle('  “Hello”   world’s end. ')).toBe('"Hello" world\'s end')
  })
})
