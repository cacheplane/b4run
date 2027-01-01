import { parseWindsGrid, type WindsGrid } from "./winds-aloft.js"

/**
 * NOAA's Global Forecast System, through the GRIB filter on its NOMADS server:
 * a small box of a forecast, for a few fields and levels. No key. NOAA retired
 * the winds-aloft tables aviationweather.gov used to serve (Service Change
 * Notice 26-47), and names no service that replaces them for the US.
 *
 * NOMADS asks scripts to wait 10 seconds between fetches, so requests go one at
 * a time with that gap, which holds for this process only. Every forecast is
 * kept for an hour: a given run and hour never changes. `B4_GFS_BASE_URL`
 * points it at a local stub, which gets no gap.
 */
export const GFS_DEFAULT_BASE_URL = "https://nomads.ncep.noaa.gov"
const GAP_MS = 10_000
/** The longest a caller waits for its turn before being told to try later. */
const MAX_WAIT_MS = 45_000
const TTL_MS = 60 * 60_000
const DEFAULT_TIMEOUT_MS = 20_000
/** Grid points kept across all forecasts, about 400 short routes' worth. */
const MAX_CACHED_POINTS = 50_000

/** The file is not on the server: that run has not reached this hour yet. */
export class GfsNotPublished extends Error {}

const busy = () => new Error("too many forecasts are waiting for NOAA's server")

/** One request, shared by every caller that wants the same forecast meanwhile. */
interface Job {
  readonly answer: Promise<WindsGrid>
  started: boolean
  /** Callers still waiting. A job everyone gave up on is never sent. */
  callers: number
}

export class GfsClient {
  readonly #baseUrl: string | undefined
  readonly #now: () => number
  readonly #gapMs: number | undefined
  readonly #timeoutMs: number
  readonly #maxCachedPoints: number
  readonly #cache = new Map<string, { readonly at: number; readonly grid: WindsGrid }>()
  readonly #jobs = new Map<string, Job>()
  #queue: Promise<unknown> = Promise.resolve()
  #lastRequestMs = Number.NEGATIVE_INFINITY

  constructor(
    options: {
      readonly baseUrl?: string
      readonly now?: () => number
      readonly gapMs?: number
      readonly timeoutMs?: number
      readonly maxCachedPoints?: number
    } = {},
  ) {
    this.#baseUrl = options.baseUrl
    this.#now = options.now ?? (() => Date.now())
    this.#gapMs = options.gapMs
    this.#timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.#maxCachedPoints = options.maxCachedPoints ?? MAX_CACHED_POINTS
  }

  /** Forget every cached forecast, so the next request goes to the network. */
  clearCache(): void {
    this.#cache.clear()
  }

  /**
   * The forecast at a path of the server: at once from the cache, or after the
   * requests before it. Only an answer that reads as the forecast asked for is
   * kept, so a bad one is asked for again.
   */
  async get(
    path: string,
    times: { readonly runMs: number; readonly validMs: number },
    signal?: AbortSignal,
  ): Promise<WindsGrid> {
    signal?.throwIfAborted()
    const override = this.#baseUrl ?? process.env.B4_GFS_BASE_URL
    const url = `${(override ?? GFS_DEFAULT_BASE_URL).replace(/\/$/, "")}${path}`
    const cached = this.#cache.get(url)
    if (cached && this.#now() - cached.at <= TTL_MS) return cached.grid
    const gapMs = this.#gapMs ?? (override === undefined ? GAP_MS : 0)
    const job = this.#jobs.get(url) ?? this.#enqueue(url, times, gapMs)
    job.callers += 1
    try {
      return await abortable(job.answer, signal)
    } finally {
      job.callers -= 1
    }
  }

  /** Milliseconds until the gap after the last request is over. */
  #gapLeft(gapMs: number): number {
    return Math.max(0, Math.min(gapMs, this.#lastRequestMs + gapMs - this.#now()))
  }

  #enqueue(url: string, times: { runMs: number; validMs: number }, gapMs: number): Job {
    const ahead = [...this.#jobs.values()].filter((job) => !job.started).length
    if (this.#gapLeft(gapMs) + ahead * gapMs > MAX_WAIT_MS) throw busy()
    let expired = false
    let expire = () => {}
    const tooLong = new Promise<never>((_resolve, reject) => {
      expire = () => {
        expired = true
        reject(busy())
      }
    })
    // Slow answers ahead of it can still hold a request past the limit.
    const timer = setTimeout(() => expire(), MAX_WAIT_MS)
    const turn = this.#queue.then(async () => {
      if (expired || job.callers === 0) throw busy()
      const waitMs = this.#gapLeft(gapMs)
      if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs))
      if (expired || job.callers === 0) throw busy()
      clearTimeout(timer)
      job.started = true
      const grid = await this.#fetch(url, times)
      this.#keep(url, grid)
      return grid
    })
    const job: Job = {
      answer: Promise.race([turn, tooLong]).finally(() => {
        clearTimeout(timer)
        this.#jobs.delete(url)
      }),
      started: false,
      callers: 0,
    }
    // Each caller handles the answer; the queue only waits for it.
    job.answer.catch(() => {})
    this.#queue = turn.catch(() => {})
    this.#jobs.set(url, job)
    return job
  }

  async #fetch(url: string, times: { runMs: number; validMs: number }): Promise<WindsGrid> {
    this.#lastRequestMs = this.#now()
    const response = await fetch(url, {
      headers: { "user-agent": "vfr-flight-planner-example" },
      signal: AbortSignal.timeout(this.#timeoutMs),
    })
    if (response.status === 404) throw new GfsNotPublished("not published")
    if (!response.ok) throw new Error(`nomads.ncep.noaa.gov returned ${response.status}`)
    const grid = parseWindsGrid(new Uint8Array(await response.arrayBuffer()))
    if (grid.runMs !== times.runMs || grid.validMs !== times.validMs) {
      throw new Error("the server answered with another run or hour")
    }
    return grid
  }

  /** Cache a forecast, dropping stale ones and then the oldest until the rest fit. */
  #keep(url: string, grid: WindsGrid): void {
    this.#cache.delete(url)
    this.#cache.set(url, { at: this.#now(), grid })
    let points = 0
    for (const entry of this.#cache.values()) points += entry.grid.points.length
    for (const [key, entry] of this.#cache) {
      const stale = this.#now() - entry.at > TTL_MS
      if (key === url || (!stale && points <= this.#maxCachedPoints)) continue
      this.#cache.delete(key)
      points -= entry.grid.points.length
    }
  }
}

/** The answer, or the caller's own cancellation if that comes first. */
function abortable<T>(answer: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (signal === undefined) return answer
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason)
    signal.addEventListener("abort", onAbort, { once: true })
    answer.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort))
  })
}

/** One shared client per process, so the cache and the gap hold for every tool call. */
export const gfs = new GfsClient()
