# Design system (civic)

The app-wide look since sprint 2026-12 (decision **M1**): light, warm off-white
pages, white cards, teal accent, Inter for text and Space Grotesk for headings.
Source: `design/civic-app-onboarding.html` and `onboarding-build-planv1.1.md` §7.

| Where | What |
|---|---|
| `src/components/ui/tokens.ts` | **Single source of truth** for colors + the documented contrast pairs |
| `src/app/globals.css` | Mirrors the tokens in Tailwind v4 `@theme` (utilities: `bg-surface`, `text-ink`, `border-line`, `text-accent` …), radii, shadows, type scale, focus ring |
| `src/components/ui/tokens.test.ts` | Fails if globals.css drifts from tokens.ts or any documented pair drops below WCAG AA |
| `src/components/ui/*` | Primitives (below) |
| `src/components/layout/*` | App shell: header, bottom tab bar, footer |
| `src/lib/display/*` | Pure display helpers: `tone.ts` (status/stance → tone), `titles.ts` (readable titles) |
| `/dev/design` | Gallery of every token and primitive with static fixtures (404 in production unless `ENABLE_DEV_ROUTES` is set) |

## Tokens

### Colors

| Token | Hex | Use |
|---|---|---|
| `canvas` | `#F6F5F1` | Page background |
| `surface` | `#FFFFFF` | Cards, header, footer, sheets |
| `sunken` | `#F1EFEA` | Inset panels, empty / coming-soon panels, hover on rows |
| `pill` | `#ECEAE4` | Neutral badge background, skeletons, avatar initials |
| `ink` | `#15171C` | Primary text, headings |
| `muted` | `#4A4F5A` | Secondary text. **Never use anything lighter for text** |
| `line` | `#DAD8D1` | Card / section borders (decorative) |
| `line-strong` | `#8C8A82` | Form-control borders (≥ 3:1, WCAG 1.4.11) |
| `divider` | `#ECEAE4` | Rows inside a card |
| `rule` | `#E3E1DA` | Header / footer rules |
| `dash` | `#C9C6BD` | Dashed placeholder borders |
| `accent` | `#0B6B5D` | Primary buttons, links, active nav, focus ring |
| `accent-hover` | `#08544A` | Hover for accent |
| `accent-soft` / `accent-soft-hover` | `#E3F0EC` / `#D3E8E1` | Selected chips, soft buttons, banners |
| `on-accent` | `#FFFFFF` | Text on any solid fill (accent, success, danger, warning, info, ink) |
| `badge-bg` / `badge-ink` | `#FBEBDD` / `#9A4A0C` | Context labels on feed cards ("Hearing Thursday") |

### Semantic colors (stance and status)

Re-derived from the old dark-theme colors (CLAUDE.md) for a light theme. Each
tone has an ink (text, icon, solid fill), a soft background and a line.

| Tone | Ink | Soft | Line | Stance | Legislation status |
|---|---|---|---|---|---|
| `success` | `#166534` | `#E7F5EC` | `#9ED1B0` | Support | Enacted, Adopted, Passed |
| `danger` | `#B42318` | `#FDECEA` | `#F2B8B2` | Oppose | Vetoed, Failed, Withdrawn |
| `warning` | `#8A5300` | `#FDF3DC` | `#EBC77E` | Neutral | Committee, Laid over |
| `info` | `#1D4ED8` | `#E8EFFD` | `#AFC4F4` | Watching / Following | Hearing scheduled |
| `neutral` | `muted` | `pill` | `line` | — | Introduced, Filed, anything else |

Mapping lives in `src/lib/display/tone.ts` (`statusTone`, `STANCE_TONE`).

### Contrast

Every pair in `contrastPairs` (tokens.ts) is tested: ink and muted on every
surface, accent links on canvas/surface/accent-soft, white on every solid fill,
each semantic ink on its soft background, on surface and on canvas (all ≥ 4.5:1),
and the non-text pairs (focus ring, control borders ≥ 3:1). Add a pair there
before you use a new combination for text.

### Type

Inter (`font-sans`, body) and Space Grotesk (`font-display`, headings), self-hosted
in `src/components/onboarding/fonts.ts` and set on `<html>`.

| Utility | Size / line height | Use |
|---|---|---|
| `text-display` | 36 / 1.1 | Page title (≥ sm) |
| `text-display-sm` | 28 / 1.15 | Page title (phones), detail headlines |
| `text-title` | 22 / 1.2 | Big numbers, section titles on detail pages |
| `text-heading` | 18 / 1.3 | Card and section headings |
| `text-body` | 15 / 1.5 | Default text |
| `text-small` | 13 / 1.45 | Secondary text, buttons `sm` |
| `text-caption` | 12 / 1.4 | Metadata, badges |
| `text-overline` | 11, +0.06em, uppercase, bold | Kind labels above titles ("TOPIC") |

### Radii, elevation, spacing

- `rounded-tile` 12 px (inputs, inner tiles), `rounded-card` 14 px (cards, sections), `rounded-full` (buttons, chips, badges).
- `shadow-card` (hover on cards), `shadow-raised` (menus, popovers), `shadow-sheet` (bottom sheets). Cards are flat by default: border, no shadow.
- Spacing uses Tailwind's 4 px scale. Page gutters 16 px on phones, 32 px from `sm`; 24 px between page sections, 20 px between cards in a grid, 16–20 px card padding.
- Widths (`Container` / `PageShell`): `narrow` 768 px (detail, settings), `default` 1024 px, `wide` 1280 px (home, grids).

### Focus

One ring everywhere: `:focus-visible { outline: 2px solid accent; outline-offset: 2px }`
(globals.css). Stretched-link cards draw the ring on the card (`after:` outline).

## Primitives (`@/components/ui`)

| Component | Notes |
|---|---|
| `Button`, `ButtonLink`, `buttonClasses()` | Variants `primary` `secondary` `soft` `ghost` `danger`; sizes `sm` `md` `lg`. Every size is ≥ 44 px tall on touch screens (`sm` is 36 px from `md` up). Pills. |
| `IconButton` | 44 × 44, needs `aria-label` |
| `Card`, `CardList`, `cardClasses()` | Variants `card` `sunken` `dashed` `accent`. `CardList` = rows separated by dividers |
| `Badge` | Tones `neutral` `accent` `success` `danger` `warning` `info` `badge` |
| `StatusPill` | Legislation status string → tone |
| `StanceBadge` | Icon + text ("Supports"), never color alone |
| `Chip` | Toggle button with `aria-pressed` and a check icon when selected |
| `SectionHeader` | Overline kind label, `h2` title, optional count, "See all" link with a descriptive `aria-label` |
| `EmptyState` | `standalone` (dashed panel) or `inline` (inside a card). Say what's missing and what to do |
| `Skeleton`, `SkeletonCard` | Decorative; wrap in `role="status"` with a label |
| `Avatar` | Photo with initials fallback; decorative unless `label` is passed |
| `PageShell`, `PageHeader`, `Container` | `<main>` with width + gutters; header with back link, kind, `h1`, description, actions |
| `Tabs` | URL tabs with `aria-current`; scroll inside themselves on phones |
| `SegmentedControl` | In-page choice (client), buttons with `aria-pressed` |
| `Field`, `Input`, `Select`, `Textarea`, `controlClasses` | 44 px controls, `line-strong` borders, visible or `sr-only` labels |

## App shell

- **Header** (`layout/Header.tsx`), every page except full-screen `/welcome`: logo, Home / Search / Watchlist / Council (≥ 768 px), notifications bell, account menu or Sign in. Below 768 px it's one row: logo ("NYC Tracker"), bell, avatar.
- **Bottom tab bar** (< 768 px): the same four destinations with icons and labels; the footer reserves its height.
- **Footer**: logo, Browse / About links, data credit.
- Watchlist sends guests to `/login?next=/following`.
- Skip link to `#content`.

## Rules

**Do**
- Use tokens (`bg-surface`, `text-muted`, `border-line`) and primitives. If a color is missing, add it to `tokens.ts` + globals.css + a contrast pair.
- Keep every tap target ≥ 44 px on phones (`min-h-11`), and check 375 px has no horizontal scroll.
- Show stance and status as text plus color. Stance counts are always in the order Support · Oppose · Neutral.
- Show party as plain text, never colored or as an icon (gov-expert-brief §2.2).
- Use `readableTitle()` (src/lib/display/titles.ts) whenever there is no AI headline. Keep the official title available on detail pages.
- Use plain sentence case for headings and buttons ("Search legislation", "Post comment").
- Make whole cards clickable with a stretched link on the heading; put other buttons above it (`relative z-10`). Never nest a button inside a link.

**Don't**
- Don't use raw palette classes (`slate-*`, `indigo-*`, `emerald-*`, `bg-white`, `text-white`) or `backdrop-blur` cards in pages that are on the civic system.
- Don't put text lighter than `muted`, or use opacity to dim text.
- Don't hide actions behind hover only (keyboard and touch users can't see them).
- Don't use brand colors for social platforms (they fail contrast on light).
- Don't use evaluative words in generated copy (gov-expert-brief §6).

## Migration status

Restyled: home (widget page), legislation list + detail (stance, follow, sponsors,
timeline, comments), council members list + member page, "See all" section page,
trending, user profile (incl. profile editing), watchlist (`/following`),
followers, notifications, notification settings, login, terms (+ accept), about, 404.

Still on the legacy `nyc-*` tokens (kept in globals.css, marked LEGACY): admin
pages, feedback board, neighborhood map + proposal pages, the flag-off legacy
home page. Move them with the same primitives; once
none use `nyc-*`, delete the legacy block.
