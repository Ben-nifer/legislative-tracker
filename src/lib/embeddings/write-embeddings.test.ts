import { describe, expect, it } from 'vitest'
import { EMBED_WRITE_CHUNK, writeEmbeddings } from './embed-content'

type Row = { content_item_id: string }
const rows = (n: number): Row[] => Array.from({ length: n }, (_, i) => ({ content_item_id: `id-${i}` }))

// Minimal stand-in for supabase.from('content_embeddings').upsert(...)
function fakeSupabase(results: ({ message: string } | null)[]) {
  const calls: Row[][] = []
  let n = 0
  const client = {
    from: (table: string) => {
      expect(table).toBe('content_embeddings')
      return {
        upsert: async (batch: Row[]) => {
          calls.push(batch)
          return { error: results[n++] ?? null }
        },
      }
    },
  }
  return { client: client as never, calls }
}

const noSleep = async () => {}

describe('writeEmbeddings', () => {
  it('writes in small chunks so one request stays well under the statement timeout', async () => {
    const { client, calls } = fakeSupabase([])
    await writeEmbeddings(client, rows(128), { sleep: noSleep })
    expect(calls.map((c) => c.length)).toEqual([32, 32, 32, 32])
    expect(EMBED_WRITE_CHUNK).toBe(32)
    expect(calls.flat().map((r) => r.content_item_id)).toEqual(rows(128).map((r) => r.content_item_id))
  })

  it('retries a chunk that hit the statement timeout, then carries on', async () => {
    const timeout = { message: 'canceling statement due to statement timeout' }
    const { client, calls } = fakeSupabase([null, timeout, timeout, null, null])
    await writeEmbeddings(client, rows(100), { sleep: noSleep })
    expect(calls.map((c) => c.length)).toEqual([32, 32, 32, 32, 32, 4])
    expect(calls[1]).toEqual(calls[2])
    expect(calls[2]).toEqual(calls[3])
  })

  it('gives up after three timeouts on the same chunk', async () => {
    const timeout = { message: 'canceling statement due to statement timeout' }
    const { client } = fakeSupabase([timeout, timeout, timeout])
    await expect(writeEmbeddings(client, rows(10), { sleep: noSleep })).rejects.toThrow(/Embedding upsert failed: canceling statement/)
  })

  it('does not retry other errors', async () => {
    const { client, calls } = fakeSupabase([{ message: 'violates foreign key constraint' }])
    await expect(writeEmbeddings(client, rows(10), { sleep: noSleep })).rejects.toThrow(/foreign key/)
    expect(calls).toHaveLength(1)
  })
})
