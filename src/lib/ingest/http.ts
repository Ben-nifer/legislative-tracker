// Polite JSON client for keyed public APIs (NY Open Legislation, Congress.gov).
// Sequential requests at least `minIntervalMs` apart, a request budget per run,
// retries on 429/503 honoring Retry-After (with jitter), no retry on other errors.
// API keys travel in the query string, so every error message is scrubbed.

export class BudgetExhausted extends Error {
  constructor() {
    super('request budget exhausted')
  }
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message)
  }
}

export interface ApiClientOptions {
  name: string // for logs
  minIntervalMs: number // NY: 100 (10 req/s). Congress: 5,000/h is enforced by `maxRequests` per run.
  maxRequests: number // per client instance (one ingest run)
  deadline?: number // epoch ms; no new request starts after it
  maxAttempts?: number
  fetchImpl?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const NETWORK_ATTEMPTS = 6

export function redact(text: string): string {
  return text.replace(/([?&](?:key|api_key)=)[^&\s"']+/gi, '$1REDACTED')
}

export class ApiClient {
  requests = 0
  private last = 0
  private readonly opts: Required<Omit<ApiClientOptions, 'deadline'>> & { deadline?: number }

  constructor(opts: ApiClientOptions) {
    // Adapters forward optional settings as-is, so drop explicit `undefined`s
    // rather than let them overwrite the defaults.
    const given = Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined)) as ApiClientOptions
    this.opts = {
      maxAttempts: 3,
      fetchImpl: (...args) => fetch(...args),
      sleep: defaultSleep,
      now: () => Date.now(),
      ...given,
    }
  }

  // True once the next request would exceed the budget or the deadline
  get exhausted(): boolean {
    return this.requests >= this.opts.maxRequests || (this.opts.deadline !== undefined && this.opts.now() >= this.opts.deadline)
  }

  async getJson<T>(url: string): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      if (this.exhausted) throw new BudgetExhausted()
      const wait = this.last + this.opts.minIntervalMs - this.opts.now()
      if (wait > 0) await this.opts.sleep(wait)
      this.last = this.opts.now()
      this.requests++

      let res: Response
      try {
        res = await this.opts.fetchImpl(url, { headers: { Accept: 'application/json' } })
      } catch (err) {
        // Network errors (dropped Wi-Fi, reset connection) get more attempts and
        // longer waits than HTTP errors: ~45 s in all, so a blip can't end a long backfill.
        if (attempt >= Math.max(this.opts.maxAttempts, NETWORK_ATTEMPTS)) throw new Error(redact(`[${this.opts.name}] ${url}: ${err instanceof Error ? err.message : err}`))
        await this.opts.sleep(Math.min(1000 * 2 ** attempt, 15_000) + Math.random() * 250)
        continue
      }
      if (res.ok) return (await res.json()) as T

      if ((res.status === 429 || res.status === 503) && attempt < this.opts.maxAttempts) {
        const retryAfter = Number(res.headers.get('retry-after'))
        const base = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1000 * 2 ** attempt
        await this.opts.sleep(base + Math.random() * 250)
        continue
      }
      const body = await res.text().catch(() => '')
      throw new HttpError(res.status, redact(`[${this.opts.name}] HTTP ${res.status} for ${url}: ${body.slice(0, 200)}`))
    }
  }
}

// ---------------------------------------------------------------------------
// New York local time (Open Legislation sends and expects it with no offset)
// ---------------------------------------------------------------------------

const NY_PARTS = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

// Date → "2026-12-01T09:30:00" in New York
export function toNyLocal(date: Date): string {
  const p = Object.fromEntries(NY_PARTS.formatToParts(date).map((x) => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`
}

// "2026-12-01T09:30:00(.ffffff)" in New York → Date
export function fromNyLocal(local: string): Date {
  const m = local.match(/^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}(?::\d{2})?)(\.\d+)?)?/)
  if (!m) return new Date(NaN)
  const ms = m[3] ? Math.floor(Number(`0${m[3]}`) * 1000) : 0
  const asUtc = new Date(`${m[1]}T${m[2] ?? '00:00:00'}Z`).getTime() + ms
  // NY's offset from UTC at an instant (negative); a second pass settles DST edges
  const offset = (t: number) => new Date(`${toNyLocal(new Date(t))}Z`).getTime() - (t - (t % 1000))
  const first = asUtc - offset(asUtc)
  return new Date(asUtc - offset(first))
}
