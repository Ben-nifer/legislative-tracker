// Smoke test for the typed-interest path against the local stack (no Voyage needed:
// uses the cached phrases from the seed). Ranks each phrase on demand like
// POST /api/interests/resolve does, then removes the widgets it cached.
//
//   bash scripts/dev/with-local-env.sh tsx scripts/dev/smoke-interests.ts ["phrase" …]

import { createClient } from '@supabase/supabase-js'
import { resolveInterest } from '../../src/lib/embeddings/interests'

const DEFAULT = ['rats', 'e bike batteries', 'high speed rail', 'park slope bike lanes', 'staten island ferry', 'street trees']

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set')
  if (!/127\.0\.0\.1|localhost/.test(url)) throw new Error('Refusing: this smoke test writes widget_cache rows; local stack only')
  const supabase = createClient(url, key)
  const phrases = process.argv.slice(2).length ? process.argv.slice(2) : DEFAULT
  for (const phrase of phrases) {
    const widgetKey = `interest:${phrase}`
    await supabase.from('widget_cache').delete().eq('widget_key', widgetKey)
    const started = Date.now()
    const r = await resolveInterest(supabase, phrase)
    const ms = Date.now() - started
    console.log(`"${phrase}" → v${r.configVersion}, ${r.items.length} items, ${ms} ms${r.place ? `, place ${r.place.name}` : ''}`)
    for (const i of r.items.slice(0, 5)) console.log(`   ${i.signals.similarity?.toFixed(2) ?? '—'} ${i.title.slice(0, 90)}`)
    await supabase.from('widget_cache').delete().eq('widget_key', widgetKey)
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
