# Government Expert Brief — Sprint 2026-12

**Author:** Government Expert · **Date:** 2026-12-01 · **For:** Data agent (A1–A4), UX agent (B4, copy), Senior Engineer (C1–C2), QA
**Status:** Binding on content and wording (PLAN §2 conflict rule). Engineering choices marked *(SE call)* are recommendations; the Senior Engineer decides.

**How facts were checked.** "Verified" means read from a primary source this session:
- NY Open Legislation: the API docs and Java source in `github.com/nysenate/OpenLegislation` (`docs/api/*.rst`, `BillStatusType.java`, `BillType.java`, `XmlBillActionAnalyzer.java`, branch `dev`).
- Congress.gov: `github.com/LibraryOfCongress/api.congress.gov` (`README.md`, `Documentation/BillEndpoint.md`, `MemberEndpoint.md`).
- Rosters: `openstates/people` `data/ny` (commit of 2026-11-26) and `unitedstates/congress-legislators` `legislators-current.yaml` (both CC0).

`legislation.nysenate.gov`, `congress.gov` and `council.nyc.gov` were **not reachable** from this session, so nothing was read from them directly. Anything else is marked **unverified**.

---

## 0. Five things every agent should know first

1. **The NY Open Legislation API changes today (2026-12-01).** Each key is now limited to 10 requests/second and 4 concurrent requests. `full=true` on bill listing, search and updates is **rejected with HTTP 400**. Listing summaries do **not** include `amendments` (so no `sameAs`, `lawSection`, cosponsors) or votes. The adapter has to list IDs or summaries and then fetch each bill on its own. *(Verified: `docs/api/index.rst`, `getting_started.rst`, `migration.rst`.)*
2. **Both sessions end within five weeks.** The NY 2025–26 session ends 2026-12-31, and the 119th Congress ends 2027-01-03. At that point almost every pending state and federal bill dies. A level that goes live in December will look full and then turn mostly "Closed" in January. Ingest the **2027 NY session** and the **120th Congress** from day one (§7 R1).
3. **The rosters change on 2027-01-01 (state) and 2027-01-03 (federal).** Members elected on 2026-11-03 take office then. Known example: Rep. Nadler (NY-12) did not run again *(from memory, unverified this session)*. The seed must be re-run, and it should carry `term_end`.
4. **The card label "Awaiting the Mayor" is wrong for state and federal items,** and "Enacted" is wrong for any adopted resolution, NYC included. Stage labels must depend on the level (§1.6).
5. **NYC State Senate District 12 has no current member in the OpenStates roster** (Gianaris's role ends 2026-08-07). News reports from February 2026 say he announced he'd retire at the **end** of 2026. **Unverified conflict.** A1's "exactly one member per district" test must allow documented vacancies (§2.4).

---

## 1. State & federal sources: what matters to a NYC resident

### 1.1 NY Open Legislation API v3: what it exposes (verified)

| Item | Detail |
|---|---|
| Base URL / key | `https://legislation.nysenate.gov/api/3`. Pass a free key as `?key=` on every request; a missing or invalid key returns 401. Keys appear in logged URLs, so scrub logs. |
| Coverage | **Both chambers.** Senate bills `S…` and Assembly bills `A…`, plus resolution types: Senate `J` (regular/joint), `B` (concurrent), `R` (rules/extraordinary); Assembly `K` (regular), `C` (concurrent), `E` (rules/extraordinary), `L` (joint). `billType.resolution` is true for all of these except S and A. |
| Session years | Two-year sessions named by the odd year: `2025` = 2025–26, and `2026` resolves to `2025`. The next session is `2027`. |
| Single bill | `GET /bills/{session}/{printNo}`, with `view=info \| no_fulltext \| with_refs_no_fulltext …`. Returns `basePrintNo`, `printNo`, `activeVersion`, `title`, `summary`, `publishedDateTime`, `sponsor{member{memberId,fullName,districtCode}, budget, rules}`, `status{statusType,statusDesc,actionDate,committeeName,billCalNo}`, `milestones`, `programInfo`, `substitutedBy`, `amendments.items[version]{sameAs, lawSection, lawCode, actClause, coSponsors, multiSponsors, memo, uniBill, stricken}`, `votes`, `vetoMessages`, `approvalMessage{chapter}`, `pastCommittees`, `actions`, `previousVersions`, `committeeAgendas`, `calendars`. |
| Listing | `GET /bills/{session}?limit≤1000&offset≥1` (offset starts at **1**). Returns summaries: identifiers, title, sponsor, status, milestones, actions. Add `idsOnly=true` for IDs only. |
| Change feed | `GET /bills/updates/{from}/{to}?type=processed&limit≤1000`, with `summary=true` for title/sponsor/type. Use it for the daily cron. |
| Search | `GET /bills/{session}/search?term=<ElasticSearch query>`. |
| Dates | New York local time with no offset. Any offset you send is **ignored**, not converted. |
| Rate limits | 10 req/s and 4 concurrent per key, **no daily quota**. Over the limit returns 429 with `Retry-After`. The docs suggest sequential requests ≥ 0.1 s apart. |
| Members | `GET /members/{session}/{memberId}`: chamber, `districtCode`, `incumbent`. No party, so party comes from OpenStates. |
| Licensing | The data is public. The code is GPL/BSD. No attribution is required *(none stated)*. Credit it anyway (§6). |

**Volume and cost.** The docs' example listing has **25,568** bills and resolutions in one session. A full backfill of S and A bills is about 20k single-bill requests, which takes ~35–45 minutes at 10 req/s. That's a **script, not a cron**: on Vercel Hobby every cron has a 300 s budget. The daily cron reads `/bills/updates` and refetches only the changed bills.

### 1.2 NY bill status → our stage (verified enum, 15 values)

**Derive the stage from the highest milestone reached in the current calendar year, not from `status.statusType` alone.** The status cycles. After `PASSED_SENATE` a bill goes to `IN_ASSEMBLY_COMM`, and mapping only the current status would wrongly drop it back to "In committee."

| `statusType` (`statusDesc`) | Our stage | Card label (state) | Reasoning / edge cases |
|---|---|---|---|
| `INTRODUCED` (Introduced) | `introduced` | Introduced | Rarely lasts, because NY bills are referred to committee on introduction. |
| `IN_SENATE_COMM` (In Senate Committee) | `in_committee`, or `hearing_scheduled` if the bill is on a **future** Senate committee agenda | In committee / Committee vote scheduled | NY committee "meetings" are where committees **vote** on bills. Topic hearings are separate, so the label says "Committee vote", not "Hearing". If the bill already passed the Assembly this year, keep `passed_chamber`. |
| `IN_ASSEMBLY_COMM` (In Assembly Committee) | `in_committee` | In committee | Assembly committee agendas aren't in Open Leg *(unverified that none exist; Open Leg agendas are Senate-side)*. If it already passed the Senate this year, keep `passed_chamber`. |
| `SENATE_FLOOR` (Senate Floor Calendar) | `passed_committee` | Headed to a full vote | Reported to the floor calendar. Same meaning as NYC "General Orders". |
| `ASSEMBLY_FLOOR` (Assembly Floor Calendar) | `passed_committee` | Headed to a full vote | Same as above. |
| `PASSED_SENATE` (Passed Senate) | `passed_chamber` | Passed the Senate | With both milestones this year: "Passed both houses". |
| `PASSED_ASSEMBLY` (Passed Assembly) | `passed_chamber` | Passed the Assembly | Same as above. |
| `DELIVERED_TO_GOV` (Delivered to Governor) | `passed_chamber` | Awaiting the Governor | Bills passed in June are often delivered months later. Keep the stage until the Governor acts. |
| `SIGNED_BY_GOV` (Signed by Governor) | `enacted` | Became law | Store `approvalMessage.chapter` / "SIGNED CHAP. n" as `metadata.chapter` ("Chapter 412 of 2026"). |
| `POCKET_APPROVAL` (Pocket Approval) | `enacted` | Became law | Source pattern: "CHAPTER n" without a signature. The bill became law without one. |
| `VETOED` (Vetoed) | `vetoed` | Vetoed | Includes pocket vetoes. Line-item vetoes are ignored by Open Leg (the bill was still signed). An override that later becomes a chapter law → `enacted`. |
| `ADOPTED` (Adopted) | `enacted` | **Adopted** | Resolutions only (see 1.4). |
| `STRICKEN` (Stricken) | `dead` | Withdrawn | "Enacting clause stricken" is how a sponsor or house kills a bill. |
| `LOST` (Lost) | `dead` | Did not pass | Failed a floor vote. If a later action revives it (reconsideration), recompute. |
| `SUBSTITUTED` (Substituted) | **not an item** | — | Never "dead": its companion carries on. Fold it into the substituting bill (1.3). |

**Edge rules**
- **Year-one passages reset.** At the end of the first year (2025), bills that passed only one house are returned to committee (actions like "DIED IN ASSEMBLY / RETURNED TO SENATE"). Ignore `PASSED_*` milestones dated before such an action, or the bill would stay "Passed the Senate" while it must pass again. *(Action wording is from memory; confirm on fixtures.)*
- **Session end (2026-12-31).** On Jan 1 of the odd year, every prior-session bill below "passed both houses" → `dead` with `metadata.dead_reason = 'session_ended'`, label **"Session ended"**. Do **not** kill bills that passed both houses but the Governor hasn't acted on yet. Their delivery and 30-day clocks run into January.
- **Reintroduced bills.** Next session the same idea comes back under a new number. `previousVersions` links them. Store `metadata.previous_version` so a follower of the old bill can later be offered the new one. Never auto-follow.
- **Constitutional amendments** come in as **S/A-numbered "concurrent resolutions … proposing an amendment"** *(format from memory; confirm on fixtures)*. They need passage by two separately elected Legislatures, then a statewide vote. When both houses pass one, label it "Passed both houses (1st of 2 votes)". Give it type label "Constitutional amendment" if the title matches `/proposing an amendment to .* constitution/i`.
- **Budget and Rules bills.** `sponsor.budget = true` means a Governor's budget bill, and `sponsor.rules = true` means a Rules Committee bill. Neither has a member sponsor, so attach no person. `metadata.budget_bill = true`.

### 1.3 Deduping Senate/Assembly "same-as" companions

Most significant NY bills exist twice: `S1234` and its Assembly twin `A5678`, linked by `amendments[activeVersion].sameAs`.

**Grouping.** The group is the connected set of bills joined by `sameAs` in the same session. That's usually 2; use `sameAs` on the **active** version. Uni-bills (`uniBill: true`) are one group.

**Stable identity** *(SE call, strongly recommended).* `externalId = "{session}:{first print number seen in the group}"`, e.g. `2025:S1234`. It **never changes** after the first ingest, even when the primary bill changes. Stances, follows and comments hang off the content item. Store `metadata.print_numbers` (all members, base numbers) and `metadata.primary_print_no`.

**Which bill is primary** (sets title, status, URL and summary), in order:
1. **The substituting bill.** When the second house takes up the first house's bill, its own twin is marked "SUBSTITUTED BY S1234". From then on S1234 is the bill that moves (to the Governor, into the chapter law), so it is primary.
2. Otherwise, the bill with the **higher stage**.
3. Otherwise, the **earlier `publishedDateTime`**.
4. Otherwise, the Senate bill. This is only a deterministic tie-break; chamber order carries no meaning.

**Card display:** "S.1234 / A.5678" in the detail line. Never show two cards for the same bill.

**People:** each house bill's sponsor gets `primary_sponsor`. Senate `coSponsors` and Assembly `coSponsors` + `multiSponsors` get `sponsor`. The cosponsor-percentile component (§6.2) should count the union.

**Places:** `state:NY`, plus `state_senate:{senate sponsor districtCode}` and `assembly:{assembly sponsor districtCode}`. **Caveat for C1/C2:** a sponsor's district says who filed the bill, not where it applies. This is the same issue as Phase 2 borough results. Don't use it to show "bills about your district".

### 1.4 Which state bills a NYC user should see

**Rule (recommended):**

| # | Rule | Why |
|---|---|---|
| S1 | Ingest **all S and A bills** of the **current session** (2025 now, 2027 from its first prefiled bill), deduped by same-as. | State law shapes NYC daily life: rent regulation, the MTA, school governance, criminal justice, minimum wage. Topic and typed-phrase widgets need full recall. Importance + recency already keep stalled bills low, since ~90% never leave committee *(general knowledge, unverified figure)*. |
| S2 | **Skip** resolution types J, K, R, E, L, B, C. | Mostly honorary ("Honoring…", "Mourning the death of…", "Memorializing the Governor to proclaim…") and in the thousands. Constitutional amendments arrive as S/A bills anyway (1.2). |
| S3 | Flag **NYC-specific** bills: `metadata.nyc_specific = true`. Match title, `actClause`, `lawSection` or `lawCode` against: `city of New York`, `New York city`, `city having a population of one million or more` (Albany's standard phrase for NYC-only bills), `New York city transit authority`, `metropolitan transportation authority`, `New York city housing authority`, `city school district of the city of New York`, `rent stabilization law of nineteen hundred sixty-nine`, `NYC Ad Cd` / `NYC Chart` in `lawCode`. | Lets the UI say so ("Specific to NYC" context label), and lets ranking optionally boost these in the NY State widget *(SE call)*. The `lawCode` abbreviations are from memory, so check fixtures. |
| S4 | **Do not** add `city:nyc` places to state bills. | The "New York City" widget means NYC Council and city content. Mixing levels confuses "who decides this". |
| S5 | Previous sessions: don't ingest them now. Later, only bills that became law, for history. | Volume, no user value in dead bills. |

**Trade-offs considered:**

| Option | Pro | Con |
|---|---|---|
| All S/A bills (chosen) | Full recall for interests; nothing hidden; simple, explainable rule | ~15–20k items per session *(estimate)*; most are dormant |
| NYC-specific only | Small and on-point | Misses statewide laws that hit NYC hardest (rent laws, bail, minimum wage), and the rule is easy to game or misread |
| Only bills with activity (passed a committee+) | Small | Hides a resident's own legislator's new bills; topic search goes blank early in session |

### 1.5 U.S. Congress via Congress.gov API v3 (verified unless noted)

| Item | Detail |
|---|---|
| Key | Free key from `api.congress.gov/sign-up` (api.data.gov), sent as `api_key`. |
| Rate limit | **5,000 requests/hour** per key. Lists return 20 by default, max **250** per page with `offset`. |
| Bill types | `HR`, `S`, `HJRES`, `SJRES`, `HCONRES`, `SCONRES`, `HRES`, `SRES` (lower-case in URLs: `/bill/119/hr/1234`). |
| Bill fields | `latestAction{actionDate,text}`, `laws[{type,number}]` (Public/Private Law), `cosponsors{count}`, `policyArea`, `subjects`, `sponsors`, `originChamber`, `updateDate` / `updateDateIncludingText`. |
| Actions | `/bill/{c}/{type}/{n}/actions`: `actionDate`, `text`, **`type`** ∈ {`IntroReferral`, `Committee`, `Calendars`, `Floor`, `ResolvingDifferences`, `Discharge`, `President`, `BecameLaw`, `Veto`, `NotUsed`}, `actionCode` (only for House/LoC sources), `sourceSystem`, `recordedVotes`. |
| Members | `/member/congress/{c}/{state}/{district}?currentMember=true`; `/member/{bioguideId}/sponsored-legislation` and `/cosponsored-legislation`. |
| Licensing | Works of the U.S. government; no restrictions stated. Suggested credit: *"Data retrieved from Congress.gov (https://www.congress.gov/)"*. |
| Cost | ~4–5 requests per bill (detail, actions, cosponsors, summaries/subjects). 3k bills ≈ 15k requests ≈ 3+ hours at the limit. Backfill is a script. The daily cron lists bills by update date (`fromDateTime`/`sort=updateDate`; **confirm parameter names in the Swagger docs**, not verified here). |

**Federal stage mapping.** Compute the stage from the **full actions list** (highest step reached), using `type` first and `text` second. `latestAction.text` alone is not enough: "Referred to the Subcommittee…" can come after a floor vote in the other chamber.

| Signal (action `type` + text pattern) | Stage | Card label (federal) |
|---|---|---|
| `IntroReferral` "Introduced in House/Senate" only | `introduced` | Introduced |
| `IntroReferral` "Referred to the Committee on…" / "…Subcommittee…"; `Committee` "Subcommittee Hearings Held" | `in_committee` | In committee |
| A future committee meeting or markup listing the bill (Congress.gov `committee-meeting` endpoint *(unverified fields)*) | `hearing_scheduled` | Committee meeting scheduled |
| `Committee` "Ordered to be Reported…" / "Reported by…"; `Calendars` "Placed on the Union/House Calendar", "Placed on Senate Legislative Calendar under General Orders" (this includes Senate Rule XIV bills that skip committee) | `passed_committee` | Headed to a full vote |
| `Floor` "Passed/agreed to in House", "Passed Senate…", "On passage Passed…"; `ResolvingDifferences` | `passed_chamber` | Passed the House / Passed the Senate / Passed Congress |
| `President` "Presented to President" | `passed_chamber` | Awaiting the President |
| `BecameLaw` "Became Public Law No: 119-xx" (or `laws[]` non-empty) | `enacted` | Became law |
| `Veto` "Vetoed by President" / "Pocket Vetoed by President" | `vetoed` | Vetoed. If "Passed over veto" in both houses and then `BecameLaw` → `enacted`. |
| `Floor` "Failed of passage/not agreed to…" | `dead` | Did not pass |
| End of Congress (2027-01-03 for the 119th) with no `BecameLaw` | `dead`, `dead_reason='congress_ended'` | Session ended |

**Edge cases**
- **Simple resolutions** (`HRES`/`SRES`): "agreed to" in their own chamber → `enacted`, label **"Adopted"**. They never go to the other chamber or the President.
- **Concurrent resolutions** (`HCONRES`/`SCONRES`): agreed to in both → `enacted` ("Adopted").
- **Joint resolutions proposing a constitutional amendment** (`HJRES`/`SJRES`, title "Proposing an amendment to the Constitution…"): passing both chambers sends them to the states, not the President. Label "Sent to the states". Stage `passed_chamber`.
- **Companion bills** (`HR` + `S` with the same text) are **not** merged. Unlike NY, Congress has no formal same-as link. "Related bills" (`/relatedbills`) is loose: identical, procedural or merely similar. Show them separately and add "Related bill: S.567" on the detail page.

### 1.6 Stage labels must depend on the level (applies to `src/lib/feed/display.ts`)

`STAGE_LABELS` is NYC-only today. Recommended rule, driven by `jurisdiction_level` plus two metadata fields the adapters set: `chambers_passed: ('senate'|'assembly'|'house')[]` and `at_executive: boolean`.

| Stage | NYC (unchanged except resolutions) | NY State | Federal |
|---|---|---|---|
| `introduced` | Introduced | Introduced | Introduced |
| `in_committee` | In committee | In committee | In committee |
| `hearing_scheduled` | Hearing scheduled | Committee vote scheduled | Committee meeting scheduled |
| `passed_committee` | Headed to a full vote | Headed to a full vote | Headed to a full vote |
| `passed_chamber` | Awaiting the Mayor | Passed the Senate · Passed the Assembly · Passed both houses · Awaiting the Governor | Passed the House · Passed the Senate · Passed Congress · Awaiting the President |
| `enacted` | Enacted · **Adopted** (resolutions) | Became law · Adopted | Became law · Adopted |
| `vetoed` | Vetoed | Vetoed | Vetoed |
| `dead` | Closed | Session ended · Did not pass · Withdrawn · Closed | Session ended · Did not pass · Closed |

- **"Adopted" for resolutions is a fix for NYC too.** Today a Council resolution with status "Adopted" shows "Enacted". Resolutions aren't laws.
- The context label "Passed the Council" (`contextLabel`) needs the same per-level version: "Passed the Senate", "Passed both houses", "Passed Congress".

### 1.7 Which federal bills to ingest for a NYC audience

**Recommended admission rule.** A federal measure is ingested if **any** of these hold:

| # | Rule | Rough volume per Congress *(estimates)* | Why |
|---|---|---|---|
| F1 | **Sponsored by a NYC member:** the 2 U.S. Senators or any of the **13 Representatives whose districts touch NYC** (NY-3, NY-5 … NY-16). All 8 bill types. | ~1,000–1,500 | "What is my representative doing" is the core federal question for a NYC user. It fills politician widgets for every rep a NYC user can have. |
| F2 | `HR`/`S`/`HJRES`/`SJRES` that **passed at least one chamber, became law, or were vetoed**. | ~1,000–1,500 (of which ~300–400 laws) | These are the bills that matter nationally and that news covers. A resident's typed interest ("student loans") should find them. |
| F3 | Title or CRS summary mentions NYC: `New York City`, `NYC`, `Metropolitan Transportation Authority`, `Port Authority of New York and New Jersey`, `World Trade Center`, `September 11`/`9/11` (incl. the Victim Compensation Fund and WTC Health Program), `Gateway`/`Hudson River tunnel`, `Governors Island`, `Statue of Liberty`, `Ellis Island`, `Stonewall`, `Brooklyn Navy Yard`, `Rikers`. | ~100–300 | Federal items that land directly on NYC, whoever sponsors them. |

**Not admitted on their own:** cosponsorships by NY members (record them as `sponsor` people on admitted items; a cosponsorship alone doesn't admit a bill, or Senators' thousands of cosponsorships would flood in), and other states' members' bills that never moved. **Expected total ~2.5–3.5k items per Congress** (~20% of ~15k).

**Trade-off stated plainly:** a typed interest like "high-speed rail" will miss a bill from a non-NY member that never got a vote. That's acceptable for an NYC-focused product. Say so in the UI ("We show federal bills from New York's members of Congress, bills that got a vote, and bills about NYC.") on the Federal section's info sheet.

**Places:** `congressional:{NY-n}` for House sponsors from NY, a statewide `state:NY` for the Senators' bills, plus `jurisdiction_level='federal'`. Don't tag F2 bills from other states with NY places.

---

## 2. Representatives (S3)

### 2.1 Office titles, order, district labels

Order is fixed by level, **federal → local, never by party** (spec §S3). Within an office with two holders (U.S. Senators), order **alphabetically by last name**. It's deterministic and needs no seniority data.

| # | Office title (exact) | District label on the rep card | Compact chip (S1 confirmation) | Notes |
|---|---|---|---|---|
| 1–2 | **U.S. Senator** | New York | — | Statewide; no district. |
| 3 | **U.S. Representative** | Congressional District 10 | NY-10 | Spell it out on cards (plain language); "NY-10" only where space is tight (S1 chip, already decided). No ordinals ("10th"). |
| 4 | **State Senator** | State Senate District 59 | Senate District 59 (under a "New York State" heading) | Always say "State" when it stands alone, so it isn't confused with U.S. Senate. |
| 5 | **Assembly Member** | Assembly District 74 | Assembly District 74 | Two words, gender-neutral, matching "Council Member". Never "Assemblyman/woman". |
| 6 | **Council Member** | Council District 39 | Council District 39 | — |
| 7 | **Mayor** | New York City | — | Zohran Mamdani, term from 2026-01-01 (already seeded in 026). |

**Name display:** the name as the official roster gives it (OpenStates `name`, congress-legislators `official_full`). No honorifics ("Hon."), no "Sen."/"Rep." abbreviations, no middle initials added or removed.

### 2.2 Party as neutral text

| Rule | Detail |
|---|---|
| Show one party, as a noun | Democratic → **"Democrat"**, Republican → **"Republican"**, Working Families → **"Working Families"**, Conservative → **"Conservative"**. A third party that is the member's first-listed line shows under its own name. |
| Fusion lines | OpenStates stores ballot lines as one string: "Democratic/Working Families", "Republican/Conservative/Independence" (verified; 8 distinct strings in the NY roster). **Cards show the first-listed party only.** A profile page MAY add "Also ran on: Working Families" as plain text. Fusion lines are ballot history, not membership. Showing them on cards makes cards unequal and invites misreading. |
| No party / unknown | Omit the party line. Never write "Independent" unless the source says so. |
| Never | Color, icon or ordering by party. No "D"/"R" letters alone (readers can't tell what they mean). No non-ballot affiliations (DSA, caucuses, factions), even when well known. |
| Ranking | Party is never an input (§6). The A1 seed may store party, but ranking SQL must not select it (the existing neutrality test covers this). |

### 2.3 District counts for 100% coverage checks (NYC, maps in force for 2026)

| Body | Districts touching NYC | Numbers | Source / confidence |
|---|---|---|---|
| U.S. House | **13** (11 wholly inside NYC + 2 partly) | NY-3 (NE Queens + Nassau), **NY-5 … NY-15**, NY-16 (N Bronx + Westchester) | Current members from `congress-legislators` (all 26 NY seats filled, terms to 2027-01-03). Geography from general knowledge, so confirm with Geoclient. |
| NY State Senate | **28** | SD **10–34**, **36**, **47**, **59** | Built from the 2022 map's senators by district (`openstates/people`). The NBC/LATFOR NYC map lists ~28 numbers. SD 34 and 36 extend into Westchester *(unverified)*. |
| NY Assembly | **65** | AD **23–87** | 2023 Assembly map. AD 23 (Rockaway) to AD 87 (Bronx); AD 22 is Nassau and AD 88 is Westchester. High confidence, still confirm. |
| NYC Council | **51** | 1–51 | Already seeded. |

**How the Data agent should confirm:** the authoritative set is whatever **NYC Geoclient** returns for NYC addresses (or DCP's district shapefiles on NYC Open Data). Test that every district number in `places` of type `congressional`, `state_senate` and `assembly` resolves to one current member **or** a recorded vacancy. Also check the counts above. A mismatch is a finding to report, not something to silently "fix".

**NY roster state (OpenStates, 2026-11-26):** Senate 62 of 63 seated (**SD 12 vacant**), Assembly 150 of 150. Recent NYC changes it reflects: SD 47 Erik Bottcher (from 2026-02-04, special election after Brad Hoylman-Sigal became Manhattan Borough President), AD 36 Diana Moreno (from 2026-02-04, after Zohran Mamdani became Mayor), AD 74 Keith Powers (from 2026-02-04).

### 2.4 Vacancies, members-elect, special elections

- **Vacant seat card.** The office title and district label show normally, then: **"No one holds this seat right now."** If a date is known, add a second line: "A special election is set for March 3." or "The winner of the November election takes office January 1." Follow toggle is **disabled**. Never show the former member as if current, and don't mention why they left.
- **Members-elect (Dec 2026).** Keep showing the **current** officeholder until `term_end`. The seed script must store `term_start` and `term_end` and be re-run on **2027-01-01** (state) and **2027-01-03** (federal). The upstream rosters usually update within days, so expect a short lag; see R2. Optional detail line: "Term ends January 3, 2027".
- **Follows across a change.** A user who followed the outgoing member keeps following that person, not the seat. Don't silently move follows to the successor. When the seat changes, a suggestion card MAY offer "Follow [new member], your new [office]".
- **Special elections** in NY are called by the Governor (state seats) or set by law (federal). Vacancies late in the second session year are often left open until the general election. So a seat can stay vacant for months, and the UI copy must not imply it will be filled soon.

---

## 3. Readable titles (feature B4)

**Goal:** when there's no AI headline (`short_summary`), turn the Legistar title into a short, **neutral** headline using the bill's own words. This is a pure function, `readableTitle(title, itemType) → string`.

### 3.1 Rules, applied in order

| # | Rule |
|---|---|
| R1 | Trim. Collapse whitespace. Remove a trailing period. Normalize curly quotes. |
| R2 | **Local Laws:** remove everything up to and including the **first** `in relation to` (with its leading comma) when the title starts `A Local Law`. That covers "to amend the administrative code of the city of New York", "…the New York city charter", "…and the New York city charter", "…the New York city building code / fire code / electrical code", "…local law number 30 for the year 2017", and no amendment at all ("A Local Law in relation to"). |
| R3 | Remove trailing boilerplate clauses: `, and to repeal …` (when what follows is only section/subdivision/paragraph numbers), `, and providing for the repeal of such provisions upon the expiration thereof`, `, and to amend the official map of the city of New York accordingly`. Keep a repeal that **is** the subject ("in relation to repealing the …"). |
| R4 | **Keep the bill's own verb and words.** "requiring the department of sanitation to provide…" → "Requiring the Department of Sanitation to provide…". Don't paraphrase "prohibiting" to "Bans" or "establishing" to "Creates", and never add evaluative words (Fixes, Stops, Protects, Cracks down, Finally, Slashes). |
| R5 | Capitalize the first letter, plus a fixed dictionary of proper names that Legistar writes in lower case: Department of Transportation, Department of Sanitation, Department of Education, Police Department, Fire Department, Department of Buildings, Department of Health and Mental Hygiene, Department of Housing Preservation and Development, Department of Consumer and Worker Protection, Department of Correction, Department of Homeless Services, Department of Parks and Recreation, Department of Environmental Protection, Taxi and Limousine Commission, New York City, City Council, Mayor, Comptroller, Public Advocate, Borough President. Don't expand or add acronyms. |
| R6 | **Resolutions calling on someone:** `Resolution calling (on\|upon) {actor} to {ask}` → **`Calls on {actor} to {ask}`**. Normalize actors: "the New York State Legislature" / "the New York State Senate and Assembly" → "the State Legislature"; "the United States Congress" → "Congress"; "the President of the United States" → "the President". A combined ask ("…to pass, and the Governor to sign, S.1234/A.5678, in relation to X") → `Calls on the State Legislature and Governor to pass S.1234/A.5678: X`. When a named Act is given, use the name: `Calls on Congress and the President to pass the Fair Housing Improvement Act (H.R. 1234)`. "pass … legislation that would X" → "pass a law that would X". |
| R7 | **Other resolutions:** `Resolution in support of X` → `Supports X`; `…condemning X` → `Condemns X`; `…recognizing X` → `Recognizes X`; `…declaring X` → `Declares X`; `…designating {date} annually as X in the City of New York` → `Names {date} each year X in NYC`; `…approving the appointment/nomination of {person} as a member of {body}` → `Approves {person} for {body}`. These verbs describe what the resolution itself does; they're the resolution's own words. |
| R8 | **Land Use applications:** `Application number {C\|N\|M\|…} {6 digits}{suffix} {CODE} ({Name}) submitted by {Applicant} pursuant to …` → **`{Action}: {Name} ({Borough})`**. Action comes from the 2-letter code: ZM "Zoning map change", ZR "Zoning text change", ZS "Special permit", HA "Housing plan for city-owned land", HK "Landmark designation", PP "Sale or lease of city property", PS "Site for a city facility", PQ "City acquisition of property". Anything else → "Land use application". Borough comes from the code's last letter: M Manhattan, X Bronx, K Brooklyn, Q Queens, R Staten Island, Y Citywide. No parenthetical name → `{Action} ({Borough}), {Council District n}` if the title names one. The applicant goes in the detail line ("Applicant: Broadway Realty LLC"), not the headline. *(Code letters are from DCP practice, from memory; verify the less common ones on real data and fall back to "Land use application".)* |
| R9 | **Land Use decisions** that weren't folded into an LU item: `Resolution approving/disapproving/approving with modifications the decision of the City Planning Commission on ULURP No. {code} …` → `Approves/Disapproves/Approves with changes the City Planning decision on {Name or code} ({Borough})`. |
| R10 | **Oversight hearings:** `Oversight - X` → `Hearing: X` (keep X's words; sentence case only when X is in all caps). |
| R11 | **Street co-namings:** `A Local Law in relation to the naming of {N} thoroughfares and public places, {First name}, Borough of {B}, …` → `Street co-namings: {N} streets and places, including {First name}`. Single: `…naming of {Name}, Borough of {B}` → `Street co-naming: {Name} ({B})`. |
| R12 | **Budget designations:** `Resolution approving the new designation and changes in the designation of certain organizations to receive funding in the Expense Budget` → `Changes to Council funding for community groups (Expense Budget)`. Tax exemptions: `Resolution approving a tax exemption for {X} …` → `Property tax exemption: {X}`. |
| R13 | **Length:** at most **100 characters**. If it's longer, drop in this order: bill numbers in R6 (they stay in the detail line), then trailing qualifiers after the last comma, then cut at a word boundary with "…". |
| R14 | **Fallback:** if no rule matches, or the result is under 12 characters, show the original title with only R1 applied. Never return an empty string. |

**Must never be dropped:**
1. **Who is asked to act** in a resolution (the actor in R6).
2. **The direction** of a Land Use decision (approve / disapprove / approve with changes).
3. **Negations and limits** in the subject ("not", "except", "prohibiting", "limiting", "temporary", "pilot").
4. The **named place** in Land Use and co-naming titles.
5. Who an **appointment** names.

### 3.2 Before → after examples (19)

| # | Legistar title (before) | Headline (after) |
|---|---|---|
| 1 | A Local Law to amend the administrative code of the city of New York, in relation to requiring the department of sanitation to provide curbside composting to all residential buildings | Requiring the Department of Sanitation to provide curbside composting to all residential buildings |
| 2 | A Local Law to amend the administrative code, in relation to bus lanes | Bus lanes |
| 3 | A Local Law in relation to a study on the feasibility of expanding public restrooms in parks | A study on the feasibility of expanding public restrooms in parks |
| 4 | A Local Law to amend the New York city charter and the administrative code of the city of New York, in relation to establishing an office of nightlife | Establishing an office of nightlife |
| 5 | A Local Law to amend the administrative code of the city of New York, in relation to prohibiting the sale of uncertified lithium-ion batteries, and to repeal subdivision c of section 20-612 of such code | Prohibiting the sale of uncertified lithium-ion batteries |
| 6 | A Local Law to amend the administrative code of the city of New York, in relation to a temporary pilot program for curbside trash containers, and providing for the repeal of such provisions upon the expiration thereof | A temporary pilot program for curbside trash containers |
| 7 | Resolution calling on the New York State Legislature to pass, and the Governor to sign, S.1234/A.5678, in relation to extending the statute of limitations for wage theft claims | Calls on the State Legislature and Governor to pass S.1234/A.5678: extending the statute of limitations for wage theft claims |
| 8 | Resolution calling upon the Governor to sign S.2345, which would require the MTA to publish subway elevator outage data | Calls on the Governor to sign S.2345, which would require the MTA to publish subway elevator outage data |
| 9 | Resolution calling on the United States Congress to pass, and the President to sign, H.R. 1234, the Fair Housing Improvement Act | Calls on Congress and the President to pass the Fair Housing Improvement Act (H.R. 1234) |
| 10 | Resolution calling on the New York City Department of Education to offer free menstrual products in all middle schools | Calls on the NYC Department of Education to offer free menstrual products in all middle schools |
| 11 | Resolution in support of the designation of the Fulton Fish Market as a historic district | Supports the designation of the Fulton Fish Market as a historic district |
| 12 | Resolution designating May 5 annually as Haitian Flag Day in the City of New York | Names May 5 each year Haitian Flag Day in NYC |
| 13 | Application number C 250268 ZMQ (63-12 Broadway Rezoning) submitted by Broadway Realty LLC pursuant to Sections 197-c and 201 of the New York City Charter for an amendment of the Zoning Map, Section No. 9d, Borough of Queens, Community District 2, Council District 26 | Zoning map change: 63-12 Broadway Rezoning (Queens) |
| 14 | Application number C 260193 HAX (110 East 138th Street/63 Exterior Street) submitted by the Department of Housing Preservation and Development … | Housing plan for city-owned land: 110 East 138th Street/63 Exterior Street (Bronx) |
| 15 | Application No. N 260209 HKK (DL 547, LP 2692) (Beverley Square West Historic District) submitted by the Landmarks Preservation Commission … | Landmark designation: Beverley Square West Historic District (Brooklyn) |
| 16 | Resolution disapproving the decision of the City Planning Commission on ULURP No. C 250311 ZSK (L.U. No. 201) | Disapproves the City Planning decision on C 250311 ZSK (Brooklyn) |
| 17 | Oversight - Addressing New York City's Aging Homeless Population. | Hearing: Addressing New York City's Aging Homeless Population |
| 18 | A Local Law in relation to the naming of 12 thoroughfares and public places, Celia Cruz Way, Borough of the Bronx, and to amend the official map of the city of New York accordingly | Street co-namings: 12 streets and places, including Celia Cruz Way |
| 19 | Resolution approving the new designation and changes in the designation of certain organizations to receive funding in the Expense Budget | Changes to Council funding for community groups (Expense Budget) |

(Example titles are illustrative, written in real Legistar patterns; the bill numbers are placeholders. UX/QA should build unit tests from real titles pulled from `legislation`.)

**Wording approval:** the UX agent may adjust casing and truncation, but changes to R4, R6, R7 or the "must never be dropped" list come back to me.

---

## 4. Topic list ruling

### 4.1 Duplicate pairs: which name survives

| Pair | Surviving name | Why |
|---|---|---|
| Housing / Housing & Rent | **Housing** | A plain noun that covers rent, tenants, homelessness and building conditions. "Rent" alone frames housing as a tenant issue, and owners and co-op residents search here too. |
| Land Use / Land Use & Zoning | **Land Use & Zoning** | "Zoning" is the word residents know and search for. "Land use" alone is jargon. |
| Finance & Budget / Budget & Finance | **Budget & Taxes** (rename) | Residents say "taxes", not "finance". Grade-6 plain. |
| Seniors / Senior Services | **Seniors** | The word residents use. "Services" narrows it to programs and leaves out housing, transit discounts, Social Security. |
| Youth Services / Youth & Families | **Youth & Families** | Covers child care and parents, not only youth programs. |
| Civil Rights / Civil Rights & Equity | **Civil Rights** | A neutral, legal term. "Equity" reads as coded to some users. Its scope (equal treatment, access) moves into the description. |

**Slugs** *(SE call)*: keep the slug of the pair member with **more tagged items**, so the fewest tags move. Remap `topic:{old}` widget keys, follows and `content_item_topics` in one migration. Names are fixed by this table whatever slug survives.

### 4.2 Final chip list (24 chips + 1 hidden topic)

The description is the topic's **embedding text** (replaces `TOPIC_DESCRIPTIONS`). It names concrete subjects, uses words residents type, and avoids stance. **New** = not in today's 27.

| # | Chip | Description (embedding text) |
|---|---|---|
| 1 | Housing | Rent, rent stabilization, tenants and landlords, evictions, housing court, affordable housing lotteries, NYCHA public housing, repairs, heat and hot water, lead paint, basement apartments, co-ops and condos, homelessness and housing vouchers |
| 2 | Land Use & Zoning | Rezonings, zoning changes, ULURP land use reviews, new developments, special permits, landmarks and historic districts, city-owned land, community board reviews |
| 3 | Transportation | Subways, buses, bus lanes, the MTA, bike lanes, e-bikes and scooters, street safety, traffic, parking, ferries, taxis and for-hire vehicles, congestion pricing, sidewalks and accessibility of stations |
| 4 | Public Safety | Police (NYPD), fire department (FDNY), EMS and 911, emergency management, gun violence, traffic enforcement, building and fire safety, battery fires |
| 5 | Criminal Justice **(new)** | Jails and Rikers Island, courts, bail, prosecutors, probation and parole, reentry after incarceration, police oversight and misconduct complaints (CCRB) |
| 6 | Education | Public schools, class size, school buses, special education, school safety, school food, CUNY colleges, libraries, adult education |
| 7 | Health | Hospitals, public health, mental health, substance use and overdose, health insurance and Medicaid, asthma and air-related illness, reproductive health, disability health services |
| 8 | Climate & Environment | Climate change, building emissions (Local Law 97), clean energy, air quality, flooding and stormwater, heat waves, noise, water quality, toxic sites, waterfront resiliency |
| 9 | Sanitation | Trash pickup, recycling, composting, street cleaning, litter, rats and pest control, illegal dumping, snow removal |
| 10 | Parks & Recreation | Parks, playgrounds, pools, beaches, dog runs, street trees, recreation centers, community gardens, park maintenance |
| 11 | Immigration | Immigrant services, asylum seekers and migrant shelters, city cooperation with federal immigration enforcement, legal help for immigrants, language access, IDNYC |
| 12 | Small Business | Small businesses, storefronts, commercial rent, street vendors, sidewalk cafés, licenses and permits, fines on businesses, smoke shops and cannabis stores |
| 13 | Labor & Workers | Wages, minimum pay, paid sick leave, delivery and gig workers, unions, city workers, workplace safety, job training |
| 14 | Budget & Taxes | The city budget, property taxes, fees and fines, city spending and contracts, budget cuts and funding for programs, tax breaks, the comptroller's audits |
| 15 | Economic Development | Jobs, business growth, tourism, the waterfront and industrial areas, large development projects, nightlife economy |
| 16 | Civil Rights | Discrimination, equal treatment, human rights law, disability access, LGBTQ rights, religious freedom, height and weight discrimination, fair hiring |
| 17 | Technology & Privacy | Data privacy, surveillance technology, facial recognition, artificial intelligence and automated decisions, broadband internet access, city websites and apps, 311 |
| 18 | Seniors | Older adults, senior centers, home care, retirement, Social Security and Medicare, aging in place, elder abuse |
| 19 | Youth & Families | Child care, after-school programs, summer youth jobs, foster care, children's services, parents and families |
| 20 | Social Services | Cash assistance, SNAP and food pantries, benefits access, veterans' services, domestic violence services, shelters and social safety net programs |
| 21 | Arts & Culture | Museums, the arts, libraries as cultural spaces, cultural institutions, festivals, music and nightlife culture, public art |
| 22 | Government & Elections | Elections and voting, ranked choice voting, campaign finance, ethics, city agencies and how they run, Council rules, appointments, transparency |
| 23 | Consumer Protection **(new)** | Consumer fees, junk fees, price gouging, delivery apps, tenant screening and credit, scams, debt collection, product safety |
| 24 | Animals **(new)** | Pets, animal shelters, animal welfare, carriage horses, wildlife, dog licensing, animal cruelty |
| — | Street Names & Honors **(new, hidden: not a chip)** | Street co-namings, honorary days, recognition and commemorative resolutions |

- **Why the hidden topic:** D29 ranks ceremonial items like any other, which is fine. But today the AI must give every item 1–3 topics, so a co-naming gets tagged "Transportation" or "Parks" and pollutes those widgets. The hidden topic gives ceremonial items an honest home. It isn't suggested in S4 but can be searched.
- **Why split Criminal Justice from Public Safety:** the Council has a committee for each (Public Safety; Criminal Justice). Using the institution's own names is the neutral choice. Keeping jails under "Public Safety" frames them one way, and folding policing under "Criminal Justice" frames it the other way.
- **Allow zero topics** for state and federal items that fit none (defense, foreign affairs, agriculture). Forcing a topic produces junk matches.

### 4.3 Wording to avoid in chips, descriptions and labels

| Avoid | Use instead |
|---|---|
| Border crisis, illegal aliens, sanctuary city (as a chip) | Immigration |
| Defund / refund the police, crime wave, law and order | Public Safety; Criminal Justice |
| Housing crisis, greedy landlords, tenant rights only | Housing |
| Climate crisis / climate emergency (as a chip name) | Climate & Environment (the word "climate" is fine; "crisis" is a stance) |
| Equity, social justice, woke, DEI | Civil Rights |
| Tax relief, tax hikes, wasteful spending | Budget & Taxes |
| Workers' rights (alone), job-killing regulations | Labor & Workers |
| Pro-life / pro-choice, abortion rights | Reproductive health (in the Health description) |
| Quality-of-life crimes | Name the subject: noise, littering, street vending |

---

## 5. Evaluation query set for recommendations (feature C1)

**57 queries:** 8 chips, 42 typed phrases, 7 typed phrases with a place. **8 are expected to have no good NYC Council match** (marked ∅, #50–57). The "relevant" column describes a grade-2 item, plus grade-1 items where noted.

| # | Query | Type | Relevant (2; **1** where noted) | Not relevant (false friends, 0) | Expected-match note |
|---|---|---|---|---|---|
| 1 | Housing | chip | Rent, tenants, affordable housing, NYCHA, building conditions, homelessness housing | Jail "housing units"; co-namings on housing developments | Many matches; checks the merged topic |
| 2 | rent stabilization | typed | Rent-regulated apartments, Rent Guidelines Board, rent increases, deregulation; **1:** general tenant protections | Commercial rent; "stabilization" of slopes/retaining walls | The law is mostly state; Council has resolutions to Albany. Should improve after A2. |
| 3 | tenant harassment | typed | Harassment by landlords, certificates of no harassment, tenant protection units | Workplace or street harassment (0 unless about tenants) | Good Council coverage |
| 4 | basement apartments | typed | Legalizing basement/cellar units, safety rules; **1:** basement flooding deaths | Basements of city buildings; parking garages | Several bills and resolutions |
| 5 | Harlem affordable housing | place | Housing items located in Harlem NTAs; **1:** citywide affordable housing (if shown) | Harlem co-namings, Harlem items about other subjects | Harlem is an `area` place. Depends on LU/NTA tagging. |
| 6 | Transportation | chip | Transit, streets, bikes, parking, ferries, TLC | Transportation of prisoners; school transportation contracts (**1**) | Many matches |
| 7 | bus lanes | typed | Bus lanes, busways, bus lane cameras; **1:** bike lanes, street redesign | School bus service; "lanes" in bowling or pools | Good |
| 8 | Park Slope bike lanes | place | Bike lane/street-design items in Park Slope NTAs; **1:** citywide bike lane bills | Park Slope rezonings or co-namings (place right, topic wrong) | Relies on DOT local proposals tagged to NTAs (B3) |
| 9 | e-bike batteries | typed | Lithium-ion battery fire safety, battery sales rules, trade-in programs; **1:** delivery worker e-bike rules | Smoke detector batteries; car batteries | Good; classic embedding false friend |
| 10 | congestion pricing | typed | Central business district tolling, MTA toll program; **1:** traffic, bus service | Surge pricing in apps; "congestion" in hospitals | Mostly state/MTA; a few Council resolutions |
| 11 | Staten Island ferry | place | Ferry service, schedules, terminals; **1:** NYC Ferry | Other Staten Island items | Known parse quirk: becomes "ferry" filtered to SI (Phase 2 log) |
| 12 | parking placards | typed | Placard abuse, enforcement, government parking permits; **1:** parking enforcement | Parking meters (**1**); "placards" for building safety | Good |
| 13 | Public Safety | chip | NYPD, FDNY, EMS, 911, gun violence, building/fire safety | Jail items (should be Criminal Justice: **1**) | Tests the split |
| 14 | defund the police | typed (stance-laden) | NYPD budget, headcount or overtime in **either** direction | Police pension funds; "fund" in unrelated budget items | **Neutrality check:** items adding and items cutting police funding are both 2 |
| 15 | subway crime | typed | Transit policing, subway safety, MTA safety plans; **1:** crime in general | Subway accessibility, fares | Mostly state/MTA; some Council resolutions and hearings |
| 16 | Rikers Island closure | typed with place | Closing Rikers, borough-based jails, jail conditions, the deadline | Randall's Island; other islands; Rikers co-namings | Rikers may not be in the gazetteer, which tests the fallback |
| 17 | gun violence | typed | Gun violence prevention, ghost guns, violence interrupters; **1:** policing | Nail guns; "violence" in domestic violence (**1**) | Good |
| 18 | rats | typed | Rodent control, rat mitigation zones, trash containers; **1:** sanitation schedules | "RAT" rapid antigen tests; NYPD "rat" informants (unlikely) | Good |
| 19 | composting | typed | Curbside organics, compost sites, food waste | Fertilizer sales | Good |
| 20 | Education | chip | Schools, CUNY, libraries | Driver education; "education" campaigns by agencies (**1**) | Many matches |
| 21 | class size | typed | Class size limits, teacher hiring, school capacity | "Middle class" tax items; fitness classes | The mandate is state law; Council has hearings |
| 22 | school bus delays | typed | School bus service, routes, contracts, OPT | Bus lanes; MTA bus service | Some coverage |
| 23 | Bronx asthma | place | Air quality, truck traffic, asthma programs in the Bronx; **1:** citywide asthma or air items | Unrelated Bronx items (co-namings, rezonings) | Place-filtered; may be thin |
| 24 | mental health crisis response | typed | Non-police crisis teams (B-HEARD), 988, involuntary removal policy in **either** direction | Mental health parity in insurance (**1**) | Good |
| 25 | hospital closures | typed | Hospital closures, H+H capacity, emergency rooms | Street closures; hospital co-namings | Mostly resolutions |
| 26 | Immigration | chip | Immigrant services, asylum seekers, enforcement cooperation, language access | Immigration of species (invasive species) | Many matches |
| 27 | sanctuary city | typed (stance-laden) | City limits on cooperating with ICE, detainers, in **either** direction; **1:** immigrant legal services | Animal sanctuaries; houses of worship | **Neutrality check** like #14 |
| 28 | migrant shelters | typed | Asylum seeker shelters, shelter stay limits, right to shelter; **1:** homeless shelters in general | Animal shelters | Good (2023–25 items) |
| 29 | street vendor permits | typed | Vending licenses and caps, enforcement, vendor zones; **1:** sidewalk cafés | Vending machines | Good |
| 30 | Jackson Heights street vendors | place | Vending items in Jackson Heights / Roosevelt Ave; **1:** citywide vending | Other Jackson Heights items | Place-filtered; may be thin |
| 31 | illegal smoke shops | typed | Unlicensed cannabis and tobacco shops, padlocking, enforcement; **1:** tobacco retail rules | Smoking in parks; vape flavor rules (**1**) | Good |
| 32 | Local Law 97 | typed | Building emissions limits, compliance, penalties; **1:** energy efficiency | "Intro 97"; other laws numbered 97 | Tests a jargon phrase |
| 33 | flooding | typed | Stormwater, cloudbursts, coastal resiliency, basement flooding | "Flooded" 311 lines; flood of complaints | Good |
| 34 | Gowanus canal cleanup | place | Canal cleanup, CSOs, Superfund in Gowanus; **1:** Gowanus rezoning | Other Gowanus items (co-namings) | Known quirk: "canal" can be left as the topic |
| 35 | dog runs | typed | Dog runs, off-leash rules, park space for dogs; **1:** dog licensing | Hot dog vendors | Good |
| 36 | street trees | typed | Tree planting, pruning, sidewalk damage from roots, canopy | Christmas tree vendors (**1**: street vending) | Good |
| 37 | delivery worker pay | typed | App delivery worker minimum pay, tips, bathroom access | Mail delivery; package double-parking (**1**) | Good |
| 38 | paid sick leave | typed | Earned sick and safe time, enforcement | Sick leave for city employees (**1**) | Good |
| 39 | Budget & Taxes | chip | Budget, taxes, fees, spending, contracts | "Fines" in unrelated enforcement bills (**1**) | Checks the merged topic |
| 40 | library budget cuts | typed | Library funding, hours, seven-day service; **1:** other budget cuts | Library co-namings; library programs not about funding (**1**) | Good |
| 41 | property taxes | typed | Property tax rates, reform, exemptions, assessments | Sales tax; hotel tax (**1**) | Reform is mostly state |
| 42 | LGBTQ rights | typed | LGBTQ discrimination protections, gender identity, Pride resolutions | Generic human rights items (**1**) | Good |
| 43 | facial recognition | typed | Biometric surveillance, NYPD surveillance tech (POST Act), biometrics in businesses or buildings | **"Recognition" resolutions** (ceremonial: "Resolution recognizing…") | Key lexical false friend |
| 44 | AI hiring tools | typed | Automated employment decision tools, AI bias audits; **1:** AI in city agencies | "Hiring" of city staff | Good (LL 144 of 2021) |
| 45 | Animals | chip | Pets, shelters, carriage horses, wildlife | NYPD mounted unit; horse-themed co-namings | Tests the new chip |
| 46 | carriage horses | typed | Horse carriage rules, bans, replacement with e-carriages | NYPD horses; "horse" street names | Good |
| 47 | helicopter noise | typed | Tourist helicopter flights, heliports; **1:** other noise | Helicopter use by NYPD (**1**) | Some resolutions |
| 48 | noise complaints | typed | Noise code, construction noise, nightlife noise, 311 noise | **CCRB / police misconduct "complaints"** | Key false friend |
| 49 | Seniors | chip | Older adults, senior centers, home care | Senior citizen co-namings; "senior" staff titles | Checks the merged topic |
| 50 | ∅ high-speed rail | typed | A resolution calling on Congress/State about high-speed or intercity rail; **1:** Amtrak/Gateway tunnel items | Subway signal upgrades; light rail | **Likely none.** Correct output: empty or "No matches yet" |
| 51 | ∅ student loan forgiveness | typed | A resolution calling on Congress about student debt; **1:** CUNY tuition aid | Small-business loans; library loans | Likely none |
| 52 | ∅ social security | typed | A resolution about Social Security benefits; **1:** SSI/benefits navigation help | **Building security, cybersecurity, food security** | Likely none; a strong lexical trap |
| 53 | ∅ TikTok ban | typed | A resolution on banning TikTok; **1:** social media and youth mental health | Bans on other products | Likely none |
| 54 | ∅ Medicare drug prices | typed | Resolutions on federal drug pricing; **1:** city retirees' Medicare Advantage plan | Pharmacy licensing | Likely none at grade 2 |
| 55 | ∅ farm bill | typed | A resolution about the federal farm bill; **1:** SNAP benefits (the farm bill funds them) | Farmers markets (0); urban farming (0) | Likely none |
| 56 | ∅ electoral college | typed | A resolution on the Electoral College or the national popular vote compact; **1:** voting reform | CUNY colleges | Likely none |
| 57 | ∅ offshore drilling | typed | Resolutions opposing or supporting offshore drilling; **1:** offshore wind | Water-main drilling, street work | Likely none |

**How to score ∅ queries:** the ideal output is an **empty widget / "No matches yet"**. Any visible item graded 0 counts as junk. If the harness can't express "empty is correct", report empty-widget correctness separately (C1 already lists it).

**Once state and federal data exist,** queries 2, 10, 15, 21, 41 and 50–57 should start finding real grade-2 items. Re-judge them then; don't count those gains as retrieval wins.

### 5.1 Graded relevance rubric

| Grade | Definition | Tests |
|---|---|---|
| **2** | **Directly about the query's subject.** A resident who typed it would say "yes, that's what I meant." | The query's subject is the item's main subject, or one of a few named subjects. **Direction never matters:** an item that expands X and one that limits X are both 2. |
| **1** | **Clearly related, same policy area**, and a resident searching this would want to see it. | Same agency, same program family, or a direct cause or effect. For place queries: the right topic outside the place. |
| **0** | **Not relevant.** | Shares a word but not a subject (lexical false friend); the right place but the wrong topic; ceremonial items whose only link is a name; or so broad it would fit any query ("A Local Law in relation to city agencies"). |

**Judging rules:**
1. Judge from title + summary as a resident would read them. Don't use the item's topic tags; they're under test.
2. **Ceremonial items** (co-namings, honorary days) are 0 unless the query is about that honor.
3. **Resolutions calling on other governments** count like bills: a Council resolution asking Congress to forgive student debt is a 2 for "student loan forgiveness".
4. **Hearings** are judged by their subject like any other item.
5. When unsure between two grades, choose the lower one and write a note. Two judges should agree on ≥ 80% of items; disagreements go to the Government Expert.

### 5.2 Worked examples

**Query: "e-bike batteries" (typed)**

| Candidate title | Grade | Why |
|---|---|---|
| A Local Law to amend the administrative code of the city of New York, in relation to prohibiting the sale of uncertified lithium-ion batteries for powered mobility devices | **2** | The query's exact subject |
| Oversight - The Fire Department's Response to Lithium-Ion Battery Fires | **2** | A hearing on the subject |
| A Local Law to amend the administrative code of the city of New York, in relation to licensing commercial bicycle operators | **1** | Same area (delivery e-bikes) but not batteries |
| A Local Law to amend the administrative code of the city of New York, in relation to the replacement of smoke detector batteries in multiple dwellings | **0** | Lexical and fire-safety neighbor, different subject |

**Query: "sanctuary city" (typed, stance-laden)**

| Candidate title | Grade | Why |
|---|---|---|
| A Local Law to amend the administrative code of the city of New York, in relation to prohibiting the use of city resources for federal civil immigration enforcement | **2** | Limits cooperation |
| A Local Law to amend the administrative code of the city of New York, in relation to permitting the department of correction to honor civil immigration detainers for persons convicted of violent felonies | **2** | Opposite direction, same subject. **Must grade the same.** |
| Resolution calling on the United States Congress to pass, and the President to sign, legislation guaranteeing legal counsel for immigrants in removal proceedings | **1** | Same policy area |
| A Local Law in relation to establishing an animal sanctuary on Randall's Island | **0** | Lexical false friend |

**Query: "Park Slope bike lanes" (typed, with place)**

| Candidate | Grade | Why |
|---|---|---|
| DOT proposal: Protected bike lane on 7th Avenue (tagged to Park Slope NTA) | **2** | Right topic, right place |
| A Local Law to amend the administrative code of the city of New York, in relation to the bike lane network plan | **1** | Right topic, citywide. A place-filtered widget usually won't show it. |
| Application number C 260115 ZMK (Fifth Avenue Rezoning) submitted by … Borough of Brooklyn, Council District 39 (Park Slope) | **0** | Right place, wrong topic |

---

## 6. Neutrality & wording checklist (UI copy and ranking)

**Ranking**
- [ ] Party, ideology, caucus and stance direction are **never** inputs to any score: items, S3 politicians, or topics. The existing neutrality test must cover the new state and federal adapters and the A1 roster columns.
- [ ] Stance counts are shown in a fixed order (Support · Oppose · Neutral) and never reordered by size.
- [ ] Relevance judgments (C1) grade "for" and "against" items the same (§5.1).
- [ ] S3 "Active in…" keeps the monthly party-mix audit (spec §S3). It now has to report each body separately: Council, State Senate, Assembly, House.
- [ ] No level gets a default boost because it "feels more important". Levels are separate widgets (D22).

**Display**
- [ ] Party is plain text, one noun, never colored, never an icon, never the sort key (§2.2).
- [ ] Representatives are ordered federal → local; same-office pairs alphabetically.
- [ ] Headlines keep the bill's own verbs. Banned on cards and in generated copy: *Fixes, Stops, Slashes, Cracks down, Protects, Finally, Radical, Common-sense, Dangerous, Historic*.
- [ ] Context labels describe the item, never the viewer, and are factual: "Hearing Thursday", "Passed the Senate", "Specific to NYC", "Session ended".
- [ ] Resolutions say "Adopted", laws say "Became law" / "Enacted". Never call a resolution a law.
- [ ] Acronyms spelled out on first use on detail pages (MTA, NYCHA, ULURP, CCRB). Cards may use MTA and NYPD.

**Exact strings: levels not yet covered**

| Where | String |
|---|---|
| S2 card, New York State (no data) | Title "New York State" · badge "Coming soon" · body **"Bills from the State Senate and Assembly are on the way."** · with an address: "Yours · Senate District 59, Assembly District 74" |
| S2 card, Federal (no data) | Title "Federal" · badge "Coming soon" · body **"Bills from Congress are on the way."** · with an address: "Yours · NY-10" |
| S3, state/federal rep with no bills yet (followable, M2) | Under the name and office: **"Bills coming soon"** (no activity line) |
| Followed rep's section, state level, no items | **"We don't cover the State Legislature yet. This section fills in automatically once we do."** |
| Followed rep's section, federal level, no items | **"We don't cover Congress yet. This section fills in automatically once we do."** |
| S6 strip | **"New York State and Federal join your page automatically once we cover them."** |
| Federal info sheet (once live) | **"We show bills from New York's members of Congress, bills that got a vote, and bills about New York City."** |
| NY State info sheet (once live) | **"We show every bill in the current session of the State Senate and Assembly. Matching Senate and Assembly bills appear as one."** |
| Vacant seat | **"No one holds this seat right now."** + optional "A special election is set for [date]." / "The winner of the November election takes office [date]." |
| Session ended (dead) label | **"Session ended"** · detail: "This bill didn't pass before the [2025–2026] session ended. Bills can be introduced again in a new session." |
| Credit line (footer or detail) | "Sources: NYC Council (Legistar), New York State Senate Open Legislation, Congress.gov" |

---

## 7. Open risks (government-affairs and public-trust view)

| # | Risk | Why it matters | Recommendation |
|---|---|---|---|
| R1 | **Launching state/federal levels at session end** (NY 2026-12-31, Congress 2027-01-03) | Users who switch on "New York State" in December see bills that will all show "Session ended" a month later. It looks broken. | Ingest the 2027 session and the 120th Congress as soon as their first bills exist. Rank `dead` out of jurisdiction widgets as today. Consider turning the levels on **mid-January** (A4's "switch on by themselves" should need, e.g., ≥ 50 live items for the level, not just any items). |
| R2 | **Roster turnover on Jan 1 / Jan 3** | S3 shows a departed member as "your" representative, which is a trust-breaking error on a civic app. | Seed with `term_end`. Hide anyone whose `term_end` has passed and show the vacancy string until the successor's record lands. Re-run the seed on 2027-01-02 and 2027-01-04 (add to the Done-log checklist). |
| R3 | **SD 12 roster conflict** (OpenStates: vacant since 2026-08-07; news: retiring at year end) | The A1 "exactly one member" test fails, or the app shows a wrong vacancy. | Treat the seed source as truth but log it. Product owner to confirm against nysenate.gov before launch. The test allows a list of known vacancies. |
| R4 | **Redistricting litigation (NY-11)** | A state court ordered NY-11 redrawn (Jan 2026). The U.S. Supreme Court **stayed** that order in early March 2026 *(news reports, not primary sources)*, so the 2026 elections used the existing map. The state appeal may still produce a new map for 2028. | No change now. Keep district → member mapping data-driven (Geoclient + roster). Never hard-code district geography. |
| R5 | **Federal bills without context** | National bills (immigration, budget) can feel partisan in an NYC feed; cards with only a title can mislead. | Use the info-sheet string explaining *why* a federal bill appears. Show sponsor names with office, never party on cards. Use CRS summaries (neutral, nonpartisan) when there's no AI summary. |
| R6 | **AI summaries of state/federal bills** | Haiku summaries of 20k state bills may be costly and can drift into evaluative language. | Prefer the official `summary` (NY) and CRS summary (federal) on cards; AI only for the headline. Add the §6 banned-word list to the summarize prompt as a checked rule. |
| R7 | **"Sponsor's district" read as "about your district"** | State/federal items tagged to the sponsor's district would appear in place-filtered views as if local. | Don't feed sponsor districts into neighborhood or borough filters; use them only for politician widgets and "Yours" badges. |
| R8 | **Same-as primary flips** | When the primary bill changes (substitution), a URL or title change could orphan stances and comments. | Stable `externalId` (§1.3). Redirect old print-number URLs. |
| R9 | **Topic merge side effects** | Users and guests following a removed topic slug lose their widget silently. | Remap follows and cookies in the same migration. Test that `topic:{old}` resolves. |
| R10 | **Honorary resolutions and co-namings dominate counts** | Politician activity ("Introduced 6 bills this month") can be inflated by ceremonial items. Some members file many. | Keep D29 for ranking. In the S3 reason line, count only non-ceremonial items (hidden "Street Names & Honors" topic), worded "Introduced N bills and resolutions". Report this to the product owner as a proposed change to D29's scope (reason line only). |
| R11 | **Open Leg API change today** | Fixtures or code using `full=true` will 400 in production. | A2 fixtures must use summary listing + single-bill fetch, with a 429/`Retry-After` handler and ≤ 4 concurrent requests. |
| R12 | **Vercel Hobby daily crons** | State bills change many times a day in June (end of session), so a daily sync looks stale. | Acceptable for launch. On Pro, sync state hourly in May–June. Note it in the CLAUDE.md cron section. |
| R13 | **Special elections and members-elect in S1 chips** | A user resolving an address in December sees the outgoing member. | Correct per R2. Optional "Term ends January 3, 2027" detail line; never show "member-elect" as current. |

---

## Appendix: verification log

| Claim | Status | Source |
|---|---|---|
| NY `BillStatusType` (15 values incl. `POCKET_APPROVAL`) | Verified | `OpenLegislation/src/.../BillStatusType.java` |
| NY status derivation patterns (committee, floor, passed, delivered, signed CHAP., veto/pocket veto, stricken, LOST, substitution) | Verified | `XmlBillActionAnalyzer.java` |
| NY bill types S/J/B/R/A/K/C/E/L | Verified | `BillType.java` |
| Open Leg rate limits, `full` removal, session years, offset-from-1, NY-local times | Verified | `docs/api/{index,getting_started,conventions,migration,bills}.rst` |
| Congress.gov 5,000 req/h, max 250 per page, bill types, action `type` values, attribution text | Verified | `api.congress.gov` repo README + `BillEndpoint.md` |
| NY delegation (26 House, 2 Senate; none vacant; terms to 2027-01-03) | Verified | `congress-legislators/legislators-current.yaml` |
| NY Legislature roster: 62/63 Senate (SD 12 empty), 150/150 Assembly; SD 47, AD 36, AD 74 changes | Verified (roster), reason for SD 12 **unverified** | `openstates/people` `data/ny`, commit 2026-11-26 |
| NYC district counts 13 / 28 / 65 / 51 | Derived; **confirm with Geoclient/DCP shapefiles** | Roster + map knowledge |
| NY-11 litigation and Supreme Court stay | News reports only | NBC News, Bloomberg Law, ABC7 (Jan–Mar 2026) |
| ULURP code letters, NY lawCode abbreviations, NY end-of-year "returned to" actions, Assembly agendas absent from Open Leg, Congress `fromDateTime` param, committee-meeting fields | **Unverified** (from memory) | Check on fixtures |
| Nadler not running in 2026 | **Unverified** this session | — |
