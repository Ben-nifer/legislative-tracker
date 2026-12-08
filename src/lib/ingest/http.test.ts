import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiClient } from './http'

describe('ApiClient defaults', () => {
  afterEach(() => vi.unstubAllGlobals())

  // The adapters forward their own optional `sleep` / `fetchImpl` as-is, so an
  // explicit `undefined` must fall back to the defaults instead of replacing them.
  it('keeps the default sleep and fetch when options pass undefined', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const client = new ApiClient({ name: 'test', minIntervalMs: 1, maxRequests: 5, sleep: undefined, fetchImpl: undefined })

    await expect(client.getJson('https://example.test/a')).resolves.toEqual({ ok: true })
    await expect(client.getJson('https://example.test/b')).resolves.toEqual({ ok: true })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
