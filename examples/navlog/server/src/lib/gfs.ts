import { setTimeout as wait } from "node:timers/promises"

/**
 * NOAA's Global Forecast System, through the GRIB filter on its NOMADS server:
 * a small box of a forecast, for a few fields and levels. No key. NOAA retired
 * the winds-aloft tables aviationweather.gov used to serve (Service Change
 * Notice 26-47), and names no service that replaces them for the US.
 *
 * NOMADS asks scripts to wait 10 seconds between fetches, so requests go one at
 * a time with that gap, and every answer is kept for an hour: a forecast for a
 * given run and hour never changes. `B4_GFS_BASE_URL` points it at a local
 * stub, which gets no gap.
 */
export const GFS_DEFAULT_BASE_URL = "https://nomads.ncep.noaa.gov"
const GAP_MS = 10_000
const TTL_MS = 60 * 60_000
const DEFAULT_TIMEOUT_MS = 20_000

/** The file is not on the server: that run has not reached this hour yet. */
export class GfsNotPublished extends Error {}

export class GfsClient {
  readonly #baseUrl: string | undefined
  readonly #now: () => number
  readonly #gapMs: number | undefined
  readonly #timeoutMs: number
  readonly #cache = new Map<string, { readonly at: number; readonly body: Uint8Array }>()
  #queue: Promise<unknown> = Promise.resolve()
  #lastRequestMs = Number.NEGATIVE_INFINITY

  constructor(
    options: {
      readonly baseUrl?: string
      readonly now?: () => number
      readonly gapMs?: number
      readonly timeoutMs?: number
    } = {},
  ) {
    this.#baseUrl = options.baseUrl
    this.#now = options.now ?? Date.now
    this.#gapMs = options.gapMs
    this.#timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  }

  /** Forget every cached response, so the next request goes to the network. */
  clearCache(): void {
    this.#cache.clear()
  }

  /** The body at a path of the server, from the cache or after the requests before it. */
  get(path: string, signal?: AbortSignal): Promise<Uint8Array> {
    const answer = this.#queue.then(() => this.#fetch(path, signal))
    this.#queue = answer.catch(() => {})
    return answer
  }

  async #fetch(path: string, signal?: AbortSignal): Promise<Uint8Array> {
    signal?.throwIfAborted()
    const override = this.#baseUrl ?? process.env.B4_GFS_BASE_URL
    const url = `${(override ?? GFS_DEFAULT_BASE_URL).replace(/\/$/, "")}${path}`
    for (const [key, entry] of this.#cache) {
      if (this.#now() - entry.at > TTL_MS) this.#cache.delete(key)
    }
    const cached = this.#cache.get(url)
    if (cached) return cached.body
    const gapMs = this.#gapMs ?? (override === undefined ? GAP_MS : 0)
    const waitMs = Math.min(gapMs, this.#lastRequestMs + gapMs - this.#now())
    if (waitMs > 0) await wait(waitMs, undefined, signal ? { signal } : {})
    this.#lastRequestMs = this.#now()
    const timeout = AbortSignal.timeout(this.#timeoutMs)
    const response = await fetch(url, {
      headers: { "user-agent": "vfr-flight-planner-example" },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
    if (response.status === 404) throw new GfsNotPublished("not published")
    if (!response.ok) throw new Error(`nomads.ncep.noaa.gov returned ${response.status}`)
    const body = new Uint8Array(await response.arrayBuffer())
    this.#cache.set(url, { at: this.#now(), body })
    return body
  }
}

/** One shared client per process, so the cache and the gap hold for every tool call. */
export const gfs = new GfsClient()
