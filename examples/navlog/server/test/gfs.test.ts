import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { windsGrib } from "../scripts/stub-winds.mjs"
import { windsPath } from "../src/lib/forecast/winds.ts"
import { GfsClient, GfsNotPublished } from "../src/lib/gfs.ts"

const HOUR_MS = 3_600_000
const runMs = Date.UTC(2026, 9, 8, 6)
const times = { runMs, validMs: runMs + 9 * HOUR_MS }
/** A forecast over one degree square, 25 grid points; each latitude is another request. */
const box = (lat: number): string => windsPath(runMs, 9, [{ lat: lat + 0.5, lon: -92.5 }])

const forecast = (url: string): Response =>
  new Response(windsGrib(new URL(url), { dirDegTrue: 320, speedKt: 20 }))
const serve = (answer: (url: string) => Response | Promise<Response> = forecast) => {
  const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => answer(url))
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}
const client = (gapMs = 0, maxCachedPoints?: number) =>
  new GfsClient({
    baseUrl: "https://gfs.test",
    gapMs,
    ...(maxCachedPoints !== undefined ? { maxCachedPoints } : {}),
  })

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe("GfsClient", () => {
  it("keeps a forecast for an hour, then asks again", async () => {
    const fetchMock = serve()
    const gfs = client()
    await gfs.get(box(44), times)
    vi.setSystemTime(Date.now() + HOUR_MS)
    await gfs.get(box(44), times)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    vi.setSystemTime(Date.now() + 1)
    await gfs.get(box(44), times)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it("keeps only an answer that reads as the forecast asked for", async () => {
    const gfs = client()
    serve(() => new Response("<html>Maintenance</html>"))
    await expect(gfs.get(box(44), times)).rejects.toThrow(/no GRIB marker/)
    serve((url) => forecast(url.replace("f009", "f012")))
    await expect(gfs.get(box(44), times)).rejects.toThrow(/another run or hour/)
    const good = serve()
    await expect(gfs.get(box(44), times)).resolves.toMatchObject(times)
    await gfs.get(box(44), times)
    expect(good).toHaveBeenCalledTimes(1)
  })

  it("drops the oldest forecasts once it holds too many", async () => {
    const fetchMock = serve()
    const gfs = client(0, 60)
    for (const lat of [40, 41, 42]) await gfs.get(box(lat), times)
    await gfs.get(box(42), times)
    await gfs.get(box(41), times)
    expect(fetchMock).toHaveBeenCalledTimes(3)
    await gfs.get(box(40), times)
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  it("asks once when two callers want the same forecast at the same time", async () => {
    const fetchMock = serve()
    const gfs = client()
    await Promise.all([gfs.get(box(44), times), gfs.get(box(44), times)])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("leaves the gap between requests, and answers from the cache without queueing", async () => {
    const start = Date.now()
    const at: number[] = []
    serve((url) => {
      at.push(Date.now() - start)
      return forecast(url)
    })
    const gfs = client(10_000)
    await gfs.get(box(40), times)
    const second = gfs.get(box(41), times)
    const third = gfs.get(box(42), times)
    // No time passes for this one, though two requests are in line.
    await gfs.get(box(40), times)
    expect(at).toEqual([0])
    await vi.advanceTimersByTimeAsync(20_000)
    await Promise.all([second, third])
    expect(at).toEqual([0, 10_000, 20_000])
  })

  it("turns a caller away at once when the line is longer than 45 seconds", async () => {
    const fetchMock = serve()
    const gfs = client(10_000)
    const asked = Array.from({ length: 10 }, (_, i) => gfs.get(box(30 + i), times))
    const settled = Promise.allSettled(asked)
    // The first goes now and four wait 10 to 40 seconds; the rest would wait longer.
    await expect(asked[9]).rejects.toThrow("too many forecasts are waiting for NOAA's server")
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(1)
    await vi.advanceTimersByTimeAsync(60_000)
    expect((await settled).map(({ status }) => status === "fulfilled")).toEqual([
      ...Array(5).fill(true),
      ...Array(5).fill(false),
    ])
    expect(fetchMock).toHaveBeenCalledTimes(5)
  })

  it("stops waiting after 45 seconds behind slow answers, and never sends that request", async () => {
    const fetchMock = serve(async (url) => {
      await new Promise((resolve) => setTimeout(resolve, 19_000))
      return forecast(url)
    })
    const gfs = client(10_000)
    const asked = Array.from({ length: 4 }, (_, i) => gfs.get(box(30 + i), times))
    const last = expect(asked[3]).rejects.toThrow(/too many forecasts are waiting/)
    await vi.advanceTimersByTimeAsync(45_000)
    await last
    await vi.advanceTimersByTimeAsync(60_000)
    await Promise.all(asked.slice(0, 3))
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it("lets one caller cancel without losing the forecast for another, or sending what nobody wants", async () => {
    const fetchMock = serve()
    const gfs = client(10_000)
    await gfs.get(box(40), times)
    const cancel = new AbortController()
    const left = expect(gfs.get(box(41), times, cancel.signal)).rejects.toThrow("stop")
    const stayed = gfs.get(box(41), times)
    const alone = expect(gfs.get(box(42), times, cancel.signal)).rejects.toThrow("stop")
    cancel.abort(new Error("stop"))
    await Promise.all([left, alone])
    await vi.advanceTimersByTimeAsync(30_000)
    await expect(stayed).resolves.toMatchObject(times)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it("names itself without anyone's contact details", async () => {
    const fetchMock = serve()
    await client().get(box(44), times)
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toEqual({
      "user-agent": "vfr-flight-planner-example",
    })
  })

  it("reads B4_GFS_BASE_URL when it asks", async () => {
    const fetchMock = serve()
    vi.stubEnv("B4_GFS_BASE_URL", "http://127.0.0.1:4050/")
    await new GfsClient().get(box(44), times)
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`http://127.0.0.1:4050${box(44)}`)
  })

  it("tells an hour that is not published from a server that fails", async () => {
    const gfs = client()
    serve(() => new Response("", { status: 404 }))
    await expect(gfs.get(box(44), times)).rejects.toBeInstanceOf(GfsNotPublished)
    serve(() => new Response("", { status: 503 }))
    await expect(gfs.get(box(44), times)).rejects.toThrow("nomads.ncep.noaa.gov returned 503")
  })
})
