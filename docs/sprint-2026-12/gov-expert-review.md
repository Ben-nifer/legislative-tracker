# Government Expert Review: other agents' content decisions (Sprint 2026-12)

**Reviewer:** Government Expert · **Date:** 2026-12-01 · **Scope:** the five areas the Master asked about. This is a read-only review; no code was changed.
**Verdicts:** **Approve** · **Change** (exact replacement given) · **Reject**. Items are ranked by importance within each section. The list at the end ranks across all sections.

---

## 0. Required before merge (blocking)

| # | Where | Verdict | Finding / exact change |
|---|---|---|---|
| B1 | `ny-legislature.ts` people, via `nySeatExternalId` (`representatives/sql.ts`) | **Change** | Sponsor credit is keyed by **seat** (`assembly:36`), so it follows whoever holds the seat now. Today that credits Zohran Mamdani's 2025 Assembly bills to **Diana Moreno** (AD 36), Hoylman-Sigal's to **Erik Bottcher** (SD 47), and Epstein's to **Keith Powers** (AD 74). On Jan 1 every outgoing member's bills move to their successor. Crediting a bill to someone who didn't sponsor it is a public-trust error. **Required rule: sponsorship credit follows the person, not the seat.** Key on Open Legislation's person-level `sponsor.member.memberId` (e.g. `nyleg:{memberId}`), mapped to a roster member at seed time by session + chamber + district + name. If no current roster member matches, leave the sponsor unresolved. Never fall back to the current seat holder. |
| B2 | `getFeed.ts:378–381` → `statusLabel` / `contextLabel` | **Change** | The feed calls `statusLabel(i.stage, i.itemType, i.jurisdictionLevel)` **without the stage metadata**. So every state/federal `passed_chamber` card says "Passed a full vote", never "Passed the Senate", "Passed both houses" or "Awaiting the Governor/President". Pass `{ chambersPassed: metadata.chambers_passed, atExecutive: metadata.at_executive, deadReason: metadata.dead_reason }` to both functions, and carry those three fields in `widget_cache` items. |
| B3 | `display.ts` `statusLabel`, `dead` | **Change** | `dead` is always "Closed". The adapters already set `dead_reason`. Add `deadReason?: string` to `StageMeta` and map: `session_ended` and `congress_ended` → **"Session ended"**; `did_not_pass` → **"Did not pass"**; `withdrawn` → **"Withdrawn"**; anything else → **"Closed"**. Without this, in January every state and federal card reads "Closed" with no reason, which is brief risk R1. |
| B4 | `us-congress.ts` `NYC_TERMS` (F3) | **Change** | `/\bSeptember 11(th)?\b/` and `/\b9\/11\b/` admit any bill that mentions the date: the "Post-9/11 GI Bill", homeland-security and AUMF bills, "since September 11, 2001". `/\bStonewall\b/` matches Confederate "Stonewall Jackson" base-renaming bills. These measures get admitted as if they were about NYC (likely hundreds). Replace those three patterns with: `/\bWorld Trade Center Health Program\b/i`, `/\bSeptember 11th Victim Compensation Fund\b/i`, `/\b9\/11 (responders?\|survivors?\|first responders?)\b/i`, `/\bStonewall (National Monument\|Inn)\b/i`. (The brief's wording was too loose; the error is mine, not the Data agent's.) |
| B5 | `titles.ts` `passObject`, "also known as" branch | **Change** | `…to pass, and the Governor to sign, (S.3670/A.4617), also known as Daniel's Law, to establish statewide emergency crisis response councils` → `Calls on the State Legislature and Governor to pass Daniel's Law (S.3670/A.4617)`. **The subject is dropped**, and a bill's nickname tells a resident nothing. When an aka/Act name is followed by a purpose clause, try these candidates in order: full = `{verb} {name} ({nums}), {purpose}`; short = `{verb} {name}, {purpose}`; last = `{verb} a bill {purpose}`. The last one gets truncated if needed. Expected default (100 chars): `Calls on the State Legislature and Governor to pass a bill to establish statewide emergency crisis…`. Apply the same to the named-Act branch when a tail follows ("…the Communities Before Tourism Act, which would require…"). |

---

## 1. Readable titles (`src/lib/display/titles.ts`, `titles.test.ts`)

I ran all 46 test cases. The 19 brief examples are reproduced exactly. The table below covers the UX agent's extensions and deviations.

| # | Decision | Verdict | Reasoning / exact change |
|---|---|---|---|
| 1.1 | Aka and named-Act names drop the purpose clause | **Change** | See **B5**. |
| 1.2 | Repealing an old local law treated as boilerplate and dropped ("…and to repeal sections 17-313 and 20-463 of such code, relating to bookkeeping requirements for vendors" → "Vendor display and storage of goods") | **Change** | A repeal with a `relating to X` tail is substance, not numbering: it says what rule goes away. When the repeal clause carries `, relating to X`, keep it as **`{subject}, and repealing {X}`**. Expected: `Vendor display and storage of goods, and repealing bookkeeping requirements for vendors` and `A fair housing plan, and repealing affordable housing plans`. Keep dropping repeals that are only section numbers (R3 as written). R13 may still cut the clause when it's over 100 characters. |
| 1.3 | Over-long call-on resolutions drop the bill numbers as "a bill on X" / "a bill that would X" before truncating | **Approve** | The actor is kept (test asserts it), and the numbers stay in the detail line. "a bill on extending…" reads plainly. |
| 1.4 | `for the Governor` → `the Governor`; State Senate and Assembly named separately ("the State Senate") | **Approve** | Correct normalization. Naming one chamber when the title names one is more accurate than my "State Legislature". |
| 1.5 | Minimum length 6 instead of 12 | **Approve** | My own example ("Bus lanes") was under 12. The floor only needs to catch broken output. |
| 1.6 | All-caps titles title-cased (`fromAllCaps`) | **Change** | Fine for names ("Dave Chokshi"), but suffixes and agency initials break: `LLC` → "Llc", `III` → "Iii", `BSA` → "Bsa". Add to `ACRONYMS`: `LLC, LP, INC, II, III, IV, BSA, CPC, LPC, DCAS, SBS, DYCD, NYPL, HDFC, EDC, OTB`. **Remove `US`** ("LET US" would become "Let US"). `U.S.` is handled by its periods. |
| 1.7 | `Approves {person} as {role}` for non-board appointments ("Approves John Mangin as Chair of the New York City Board of Standards and Appeals") | **Approve** | It's the resolution's own verb and names who is appointed (never-drop #5). |
| 1.8 | "Sidewalk café" as Land Use code `SW` | **Approve** | The titles themselves say "revocable consent … sidewalk café", so the code reading is confirmed by the text. |
| 1.9 | `Property tax exemption: Block 471, Lot 1, Brooklyn` | **Change** | Use the same borough format as the other Land Use headlines, so R13 never cuts the borough as a "trailing qualifier": **`Property tax exemption: Block 471, Lot 1 (Brooklyn)`**. When the title ends with a borough name after the address, move it into parentheses. |
| 1.10 | Bill numbers in parentheses (`(S.3670/A.4617)`) parsed as numbers | **Approve** | Correct. |
| 1.11 | "Resolution honoring…" falls back to the raw title | **Change** (minor) | Add to R7: `honoring` → **`Honors`**, `commemorating` → **`Commemorates`**, `mourning` → **`Mourns`**. Expected: `Honors the life of a beloved teacher`. These are common, so the raw "Resolution …" fallback shows often. |
| 1.12 | Present-tense verbs on pending items ("Approves…", "Supports…", "Calls on…") | **Approve** | They describe what the item does, and the status label beside them ("In committee") says whether it has happened. This is consistent with how resolutions are reported. |
| 1.13 | Neutrality of all test outputs | **Approve** | No added evaluative words. Who is asked to act is kept in every call-on case, and Land Use direction is kept ("Approves with changes", "Disapproves"). "Condemns…" and "Declares a climate emergency" are the resolutions' own words. |

---

## 2. Card status labels (`src/lib/feed/display.ts`) vs brief §1.6

| # | Decision | Verdict | Reasoning / exact change |
|---|---|---|---|
| 2.1 | Metadata not passed by the feed | **Change** | See **B2**. |
| 2.2 | `dead` always "Closed" | **Change** | See **B3**. |
| 2.3 | `enacted`: "Adopted" for resolutions, "Enacted" (NYC) / "Became law" (state/federal) | **Approve** | Matches §1.6. Congress `HJRES`/`SJRES` are emitted as `bill`, so joint resolutions that become law correctly read "Became law". |
| 2.4 | `passed_chamber`: NYC "Awaiting the Mayor"; state/federal "Passed the Senate/Assembly/House", "Passed both houses" / "Passed Congress", "Awaiting the Governor/President"; fallback "Passed a full vote" | **Approve** | Matches §1.6. The fallback is accurate. |
| 2.5 | `hearing_scheduled`: "Hearing scheduled" / "Committee vote scheduled" / "Committee meeting scheduled" | **Approve** | Matches §1.6. (Neither new adapter sets it yet; no issue.) |
| 2.6 | Constitutional amendments that passed both houses (Congress `sent_to_states`, NY `constitutional_amendment`) | **Change** (minor) | They currently read "Passed Congress" / "Passed both houses". Add: if `metadata.sent_to_states` → **"Sent to the states"**; if NY `constitutional_amendment` with both chambers passed → **"Passed both houses (1st of 2 votes)"**. |
| 2.7 | `contextLabel` | **Approve** | "Passed the Council" stays NYC-only, and other levels use chamber names. Once B2 lands, optionally add **"Specific to NYC"** as the context label when `metadata.nyc_specific` and no other label applies (brief §6). |

---

## 3. S3 representative copy (`representatives.ts`, `StepPoliticians.tsx`, `format.ts`, roster)

| # | Decision | Verdict | Reasoning / exact change |
|---|---|---|---|
| 3.1 | Order: 2 U.S. Senators (alphabetical by last name), U.S. Representative, State Senator, Assembly Member, Council Member, Mayor | **Approve** | Matches §2.1. Party is never used for ordering. |
| 3.2 | Office titles and district labels ("Congressional District 10", "State Senate District 26", "Assembly District 74", "Council District 39", "New York" for Senators, "New York City" for the Mayor) | **Approve** | Exact §2.1 strings. |
| 3.3 | `officeLine` falls back to "Council District" for any office not in `DISTRICT_PREFIX` | **Change** (minor) | A search result for an office with a district but no prefix entry would read "… · Council District N". Make the fallback apply only when `office === 'Council Member'`. For other offices return **`{office}`** alone. |
| 3.4 | Party: one noun, first-listed ballot line (`partyLabel`: Democrat, Republican, Working Families, Conservative, Independence) | **Approve** | Matches §2.2. The card shows it as plain text after a "·". Council members and the Mayor get their party from Legistar/manual rows; **make sure those also pass through `partyLabel`** so the card never mixes "Democratic" and "Democrat" (stored values not verified). |
| 3.5 | "Active in…" cards show no party (`party: null`) while "Your representatives" cards do | **Change** (minor) | Spec §S3 puts party on every politician card. Showing it on some lists and not others looks inconsistent. Pass the party through `/api/politicians/active` (display only; ranking stays party-blind). |
| 3.6 | **"Bills coming soon"** note on followable state/federal reps before their level is live | **Approve** | Exact brief string. |
| 3.7 | Vacant seat: disabled card with **"No one holds this seat right now."**, Follow disabled, no former member shown | **Approve** | Exact brief string and behavior. Known vacancy SD 12 is recorded with its note. |
| 3.8 | `term_end` handling: state/federal members with `term_end < today` hidden → seat shows as vacant until re-seeded | **Approve** | This is R2's intended behavior. NY terms end 12-31 of the even year and federal terms 01-03 of the odd year. Still re-run the seed on 2027-01-02 and 2027-01-04. |
| 3.9 | "Coming soon" pill for offices whose roster isn't seeded | **Approve** | Correct distinction from a vacancy. |

---

## 4. Topic list (`031_topic_list_2026_12.sql`, `TOPIC_DESCRIPTIONS`)

| # | Decision | Verdict | Reasoning / exact change |
|---|---|---|---|
| 4.1 | 6 merges, survivors chosen by tag count; names per brief §4.1 | **Approve** | Names match exactly. Follows, tags and `legislation_topics` move before delete, and the old `topic:` widget cache is cleared. |
| 4.2 | 9 renames + 4 new topics, hidden `street-names-honors` | **Approve** | Matches §4.2. `admin.ts` `PREDEFINED_TOPICS` is in sync, and chip lists filter `hidden = false`. |
| 4.3 | `TOPIC_DESCRIPTIONS` | **Approve** | Verbatim from §4.2 for all 25 slugs. |
| 4.4 | The hidden topic can still be offered as a related-topic suggestion (`match_phrase_topics` doesn't filter `hidden`) | **Change** | Typing "Celia Cruz Way" could suggest "+ Street Names & Honors". Exclude `topics.hidden = true` from `match_phrase_topics` results (or filter in `interests.ts`). The summarizer must **keep** seeing it, which it does today. |
| 4.5 | Existing items aren't re-tagged for the 4 new topics | **Change** (process) | Criminal Justice, Consumer Protection, Animals and Street Names & Honors start with **zero tagged items**, so their chips run on embedding similarity alone (relevance never 1.0). Before the chips ship, run a one-off re-tag of existing items against the new list (summarizer topics only, no new summaries), or at minimum of items now tagged Public Safety, Parks or Transportation. Record it in the Done log. |
| 4.6 | Summarizer prompt says "Pick 1–3 topics" | **Change** (for state/federal only) | When state/federal items are summarized, change it to **"Pick 0–3 topics from this list only. Pick none if no topic fits."** (brief §4.2 "allow zero topics"). For NYC items it can stay 1–3. |

---

## 5. Adapters (`us-congress.ts`, `ny-legislature.ts`) vs brief §1

| # | Decision | Verdict | Reasoning / exact change |
|---|---|---|---|
| 5.1 | NY sponsor credit by seat | **Change** | See **B1**. |
| 5.2 | Congress F3 terms too broad | **Change** | See **B4**. |
| 5.3 | NY `nyc_specific` includes `metropolitan transportation authority` | **Change** | The MTA serves 12 counties, so "Specific to NYC" would be inaccurate on MTA bills. My brief listed it; remove that pattern. Keep `New York city transit authority` (NYC-only). |
| 5.4 | NY scope: S and A bills only, resolutions skipped; current session plus the next from November of the even year | **Approve** | Matches S1/S2 and R1. |
| 5.5 | NY stage: furthest milestone of the current status's calendar year; terminal map (SIGNED/POCKET_APPROVAL/ADOPTED → enacted, VETOED → vetoed, STRICKEN → dead "withdrawn", LOST → dead "did_not_pass"); SUBSTITUTED never its own item | **Approve** | Matches §1.2. The calendar-year filter correctly voids year-one passages. |
| 5.6 | NY session end: below "passed both houses" → dead "session_ended"; bills awaiting the Governor kept | **Approve** | Matches §1.2. |
| 5.7 | Same-as grouping, primary order (substituting → higher stage → earlier → Senate), stable ID = earliest-published bill | **Approve** | Matches §1.3 and R8. |
| 5.8 | NY places: `state:NY` + each sponsor's district; budget/Rules bills have no person | **Approve** | Matches §1.3. Sponsor districts are not used for neighborhood filtering (R7). |
| 5.9 | Congress F1 (2 Senators + NYC-touching House seats, all 8 types), F2 (lawmaking types that passed a chamber, reached the President, became law or were vetoed), F3; cosponsorship never admits | **Approve** | Matches §1.7. |
| 5.10 | Congress stage from the full actions list; simple resolutions enacted when their chamber agrees, concurrent when both do; constitutional joint resolutions flagged `sent_to_states`; end of Congress → dead "congress_ended" | **Approve** | Matches §1.5. Label for `sent_to_states` is in 2.6. |
| 5.11 | Congress places: House sponsor's `congressional` district; Senator → `state:NY`; no NY places for other states' bills | **Approve** | Matches §1.7. |
| 5.12 | Congress cosponsors from NY attached as `sponsor` (incl. non-NYC NY members) | **Approve** | Harmless: it only fills those members' own widgets. |

---

## Summary of required changes (ranked)

1. **NY sponsor credit must follow the person, not the seat** (`nySeatExternalId`). Key on Open Leg `memberId`, mapped at seed time; never resolve to the current seat holder. Today it credits Mamdani's bills to Diana Moreno (AD 36) and Hoylman-Sigal's to Erik Bottcher (SD 47).
2. **Feed must pass stage metadata** (`chambers_passed`, `at_executive`, `dead_reason`) to `statusLabel`/`contextLabel` and keep them in `widget_cache`. Otherwise every state/federal card says "Passed a full vote".
3. **Dead labels by reason:** `session_ended` / `congress_ended` → "Session ended"; `did_not_pass` → "Did not pass"; `withdrawn` → "Withdrawn"; else "Closed".
4. **Congress F3:** replace `September 11`, `9/11` and `Stonewall` with `World Trade Center Health Program`, `September 11th Victim Compensation Fund`, `9/11 (responders?|survivors?|first responders?)` and `Stonewall (National Monument|Inn)`.
5. **Titles, aka/Act + purpose:** candidates `{verb} {name} ({nums}), {purpose}` → `{verb} {name}, {purpose}` → `{verb} a bill {purpose}`. Expected: "Calls on the State Legislature and Governor to pass a bill to establish statewide emergency crisis…".
6. **Titles, substantive repeals:** keep `, and repealing {X}` when the repeal has a `relating to X` tail, e.g. "Vendor display and storage of goods, and repealing bookkeeping requirements for vendors".
7. **NY `nyc_specific`:** drop the `metropolitan transportation authority` pattern (the MTA is regional).
8. **Topics:** exclude hidden topics from related-topic suggestions. Re-tag existing items for the 4 new topics before their chips ship.
9. **Titles, tax exemptions:** "Property tax exemption: Block 471, Lot 1 (Brooklyn)". Add `Honors` / `Commemorates` / `Mourns` to R7.
10. **Titles, all caps:** add `LLC, LP, INC, II, III, IV, BSA, CPC, LPC, DCAS, SBS, DYCD, NYPL, HDFC, EDC, OTB` to `ACRONYMS`; remove `US`.
11. **Labels:** "Sent to the states" (`sent_to_states`); "Passed both houses (1st of 2 votes)" (NY constitutional amendment).
12. **S3:** `officeLine` uses the "Council District" fallback only for Council Member; show party on "Active in…" cards too; run council/Mayor party through `partyLabel`.
13. **Summarizer (state/federal only):** "Pick 0–3 topics from this list only. Pick none if no topic fits."
