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

describe('ApiClient network retries', () => {
  const ok = () => new Response(JSON.stringify({ ok: true }), { status: 200 })
  const dropped = () => Promise.reject(new TypeError('fetch failed'))

  // A Wi-Fi blip or a reset connection during a 40-minute backfill must not
  // end the run: network errors get more attempts and longer waits than HTTP errors.
  it('rides out a dropped connection lasting several attempts', async () => {
    const waits: number[] = []
    const fetchImpl = vi.fn().mockImplementationOnce(dropped).mockImplementationOnce(dropped).mockImplementationOnce(dropped).mockImplementationOnce(dropped).mockImplementation(async () => ok())
    const client = new ApiClient({ name: 'test', minIntervalMs: 0, maxRequests: 50, fetchImpl, sleep: async (ms) => void waits.push(ms) })

    await expect(client.getJson('https://example.test/bill')).resolves.toEqual({ ok: true })
    expect(fetchImpl).toHaveBeenCalledTimes(5)
    expect(waits.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(25_000) // ~30 s of backoff before giving up
  })

  it('still gives up when the network stays down, with the key redacted', async () => {
    const fetchImpl = vi.fn(dropped)
    const client = new ApiClient({ name: 'test', minIntervalMs: 0, maxRequests: 50, fetchImpl, sleep: async () => {} })

    const err = await client.getJson('https://example.test/bill?key=secret').catch((e: Error) => e)
    expect(String(err)).toMatch(/\[test\] https:\/\/example\.test\/bill\?key=REDACTED.*fetch failed/)
    expect(String(err)).not.toContain('secret')
    expect(fetchImpl).toHaveBeenCalledTimes(6)
  })
})
