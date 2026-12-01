import { notFound } from 'next/navigation'
import { createServiceClient } from '@/lib/supabase/server'
import { getSection } from '@/lib/feed/getFeed'
import { FeedItemRow } from '@/components/onboarding/FeedItem'
import { CardList } from '@/components/ui/Card'
import { EmptyState } from '@/components/ui/EmptyState'
import { PageHeader, PageShell } from '@/components/ui/PageShell'

// "See all" for a home-page section (recommendations plan §7.2): the shared
// widget's full cached list.
export default async function SectionPage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params
  const section = await getSection(createServiceClient(), decodeURIComponent(key))
  if (!section) notFound()

  return (
    <PageShell width="narrow">
      <PageHeader back={{ href: '/', label: 'Your page' }} title={section.title} description={section.nearby ?? undefined} />
      {section.items.length ? (
        <CardList>
          {section.items.map((item) => (
            <FeedItemRow key={item.id} item={item} />
          ))}
        </CardList>
      ) : (
        <EmptyState title="Nothing here yet" body="New items show up here as they’re introduced." />
      )}
    </PageShell>
  )
}
