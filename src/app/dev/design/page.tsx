import { notFound } from 'next/navigation'
import { Bell, FileText, Plus } from 'lucide-react'
import {
  Avatar,
  Badge,
  Button,
  ButtonLink,
  Card,
  CardList,
  EmptyState,
  Field,
  IconButton,
  Input,
  PageHeader,
  PageShell,
  SectionHeader,
  Select,
  SkeletonCard,
  Skeleton,
  StanceBadge,
  StatusPill,
  Tabs,
  Textarea,
} from '@/components/ui'
import { colors, contrastPairs, contrastRatio } from '@/components/ui/tokens'
import { readableTitle } from '@/lib/display/titles'
import { ChipDemo, SegmentedDemo } from './Interactive'
import { DevCards } from './fixtures'

// Design-system gallery (docs/design-system.md). Static fixtures only, no DB.
// 404s in production unless ENABLE_DEV_ROUTES is set.
export const dynamic = 'force-dynamic'
export const metadata = { title: 'Design system | NYC Legislative Tracker', robots: { index: false } }

const STATUSES = ['Committee', 'Hearing Scheduled', 'Laid Over in Committee', 'Enacted', 'Adopted', 'Vetoed', 'Filed (End of Session)', 'Introduced']

const BOILERPLATE = [
  'A Local Law to amend the administrative code of the city of New York, in relation to requiring the department of sanitation to provide curbside composting',
  'Resolution calling on the New York State Legislature to pass, and the Governor to sign, S.1234/A.5678, in relation to rent stabilization',
  'Application number C 260212 ZSM (West 47th Street Rezoning) submitted by 47th Street Owner LLC pursuant to Sections 197-c and 201 of the New York City Charter',
]

export default function DesignGallery() {
  if (process.env.NODE_ENV === 'production' && !process.env.ENABLE_DEV_ROUTES) notFound()

  return (
    <PageShell width="wide" className="gap-10">
      <PageHeader
        kind="Dev"
        title="Design system"
        description="Every civic primitive, rendered from static fixtures. Source of truth: src/components/ui/tokens.ts and docs/design-system.md."
        actions={<ButtonLink href="/" variant="secondary" size="sm">Back to the app</ButtonLink>}
      />

      <section aria-labelledby="g-colors" className="flex flex-col gap-4">
        <SectionHeader id="g-colors" kind="Tokens" title="Colors" />
        <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3">
          {Object.entries(colors).map(([name, hex]) => (
            <div key={name} className="overflow-hidden rounded-tile border border-line bg-surface">
              <div className="h-12 border-b border-line" style={{ background: hex }} />
              <div className="px-3 py-2">
                <div className="text-small font-semibold">{name}</div>
                <div className="font-mono text-caption text-muted">{hex}</div>
              </div>
            </div>
          ))}
        </div>
        <details className="rounded-card border border-line bg-surface p-4">
          <summary className="cursor-pointer font-semibold">Contrast pairs ({contrastPairs.length}, all checked in tokens.test.ts)</summary>
          <ul className="m-0 mt-3 grid list-none gap-2 p-0 sm:grid-cols-2 lg:grid-cols-3">
            {contrastPairs.map((p, i) => (
              <li key={i} className="flex items-center gap-2 rounded-tile px-3 py-2 text-small" style={{ background: colors[p.bg], color: colors[p.fg], outline: p.min === 3 ? `2px solid ${colors[p.fg]}` : undefined, outlineOffset: -4 }}>
                <span className="font-semibold">{p.fg}</span> on {p.bg} · {contrastRatio(colors[p.fg], colors[p.bg]).toFixed(2)}:1
              </li>
            ))}
          </ul>
        </details>
      </section>

      <section aria-labelledby="g-type" className="flex flex-col gap-3">
        <SectionHeader id="g-type" kind="Tokens" title="Type scale" />
        <Card className="flex flex-col gap-3">
          <p className="m-0 font-display text-display font-bold">Display 36 · Space Grotesk</p>
          <p className="m-0 font-display text-display-sm font-bold">Display small 28</p>
          <p className="m-0 font-display text-title font-bold">Title 22</p>
          <p className="m-0 font-display text-heading font-bold">Heading 18</p>
          <p className="m-0 text-body">Body 15 · Inter. The Council votes on bills after a committee approves them.</p>
          <p className="m-0 text-small text-muted">Small 13 · secondary text</p>
          <p className="m-0 text-caption text-muted">Caption 12 · metadata</p>
          <p className="m-0 text-overline font-bold uppercase text-muted">Overline 11 · kind label</p>
        </Card>
      </section>

      <section aria-labelledby="g-buttons" className="flex flex-col gap-3">
        <SectionHeader id="g-buttons" kind="Primitive" title="Buttons" />
        <Card className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <Button>Primary</Button>
            <Button variant="secondary">Secondary</Button>
            <Button variant="soft">Soft</Button>
            <Button variant="ghost">Ghost</Button>
            <Button variant="danger">Danger</Button>
            <Button disabled>Disabled</Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm"><Plus size={16} aria-hidden="true" />Small</Button>
            <Button size="md">Medium</Button>
            <Button size="lg">Large</Button>
            <IconButton aria-label="Notifications"><Bell size={20} aria-hidden="true" /></IconButton>
          </div>
        </Card>
      </section>

      <section aria-labelledby="g-badges" className="flex flex-col gap-3">
        <SectionHeader id="g-badges" kind="Primitive" title="Badges, status, stance, chips" />
        <Card className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            <Badge>Neutral</Badge>
            <Badge tone="accent">Accent</Badge>
            <Badge tone="badge">Hearing Thursday</Badge>
            <Badge tone="neutral">Coming soon</Badge>
          </div>
          <div className="flex flex-wrap gap-2">
            {STATUSES.map((s) => <StatusPill key={s} status={s} />)}
          </div>
          <div className="flex flex-wrap gap-2">
            <StanceBadge stance="support" />
            <StanceBadge stance="oppose" />
            <StanceBadge stance="neutral" />
            <StanceBadge stance="watching" />
          </div>
          <ChipDemo />
        </Card>
      </section>

      <section aria-labelledby="g-nav" className="flex flex-col gap-3">
        <SectionHeader id="g-nav" kind="Primitive" title="Tabs and segmented control" />
        <Card className="flex flex-col gap-4">
          <Tabs
            label="Profile sections"
            items={[
              { href: '/dev/design', label: 'Activity', current: true },
              { href: '/dev/design?tab=comments', label: 'Comments', count: 12 },
              { href: '/dev/design?tab=bookmarks', label: 'Bookmarks', count: 3 },
            ]}
          />
          <SegmentedDemo />
        </Card>
      </section>

      <section aria-labelledby="g-forms" className="flex flex-col gap-3">
        <SectionHeader id="g-forms" kind="Primitive" title="Form controls" />
        <Card className="grid gap-4 sm:grid-cols-2">
          <Field label="Search legislation" htmlFor="dev-q" hint="Keyword, bill number or council member">
            <Input id="dev-q" type="search" placeholder="e.g. composting" />
          </Field>
          <Field label="Status" htmlFor="dev-status">
            <Select id="dev-status" defaultValue="">
              <option value="">All statuses</option>
              {STATUSES.map((s) => <option key={s}>{s}</option>)}
            </Select>
          </Field>
          <Field label="Comment" htmlFor="dev-c" className="sm:col-span-2">
            <Textarea id="dev-c" placeholder="Share what you think…" />
          </Field>
        </Card>
      </section>

      <section aria-labelledby="g-cards" className="flex flex-col gap-3">
        <SectionHeader id="g-cards" kind="Topic" title="Housing" count={42} href="/dev/design" />
        <div className="grid gap-5 md:grid-cols-2">
          <CardList>
            {['Bill · In committee', 'Resolution · Hearing scheduled', 'Bill · Headed to a full vote'].map((m, i) => (
              <a key={m} href="#g-cards" className="flex flex-col gap-1 px-4 py-3 text-ink no-underline hover:bg-canvas">
                <span className="text-caption text-muted">{m}</span>
                <span className="font-semibold">{['Curbside composting in every borough', 'Support state rent-stabilization bill', 'Bike lanes on Fourth Avenue'][i]}</span>
              </a>
            ))}
          </CardList>
          <div className="flex flex-col gap-3">
            <Card>Card · white surface, hairline border, 14 px radius.</Card>
            <Card variant="sunken">Sunken · inset panel.</Card>
            <Card variant="dashed"><Badge>Coming soon</Badge> Dashed · placeholder.</Card>
            <Card variant="accent">Accent · a prompt or banner that needs attention.</Card>
          </div>
        </div>
        <DevCards />
      </section>

      <section aria-labelledby="g-titles" className="flex flex-col gap-3">
        <SectionHeader id="g-titles" kind="Display helper" title="Readable titles" description="Used only when there is no AI headline." />
        <CardList>
          {BOILERPLATE.map((t) => (
            <div key={t} className="flex flex-col gap-1 px-4 py-3">
              <span className="text-caption text-muted">{t}</span>
              <span className="font-semibold">{readableTitle(t)}</span>
            </div>
          ))}
        </CardList>
      </section>

      <section aria-labelledby="g-misc" className="flex flex-col gap-3">
        <SectionHeader id="g-misc" kind="Primitive" title="Avatars, empty states, skeletons" />
        <Card className="flex flex-wrap items-center gap-3">
          <Avatar name="Ana Rivera" size="xs" />
          <Avatar name="Ana Rivera" size="sm" />
          <Avatar name="Ana Rivera" size="md" />
          <Avatar name="Ana Rivera" size="lg" />
          <Avatar name="Ana Rivera" size="xl" label="Ana Rivera" />
        </Card>
        <div className="grid gap-5 md:grid-cols-2">
          <EmptyState icon={<FileText />} title="No results" body="Try a different keyword, or clear a filter." action={<Button variant="secondary" size="sm">Clear filters</Button>} />
          <Card padded={false}>
            <EmptyState variant="inline" title="Nothing tracked yet" body="Open any bill and follow it. It shows up here with its next hearing." />
          </Card>
          <SkeletonCard />
          <div className="flex flex-col gap-2" role="status" aria-label="Loading" aria-busy="true">
            <Skeleton className="h-6 w-1/2" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-4/5" />
          </div>
        </div>
      </section>
    </PageShell>
  )
}
