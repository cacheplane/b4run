import { afterEach, describe, expect, it, vi } from "vitest"
import { GfsClient, GfsNotPublished } from "../src/lib/gfs.ts"

const answer = (body = "x", status = 200) =>
  vi.fn(async (_url: string, _init?: RequestInit) => new Response(body, { status }))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe("GfsClient", () => {
  it("keeps an answer for an hour, then asks again", async () => {
    const fetchMock = answer()
    vi.stubGlobal("fetch", fetchMock)
    let now = 0
    const client = new GfsClient({ baseUrl: "https://gfs.test", now: () => now, gapMs: 0 })
    await client.get("/a")
    now = 60 * 60_000
    await client.get("/a")
    expect(fetchMock).toHaveBeenCalledTimes(1)
    now += 1
    await client.get("/a")
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it("asks once when two callers want the same forecast at the same time", async () => {
    const fetchMock = answer()
    vi.stubGlobal("fetch", fetchMock)
    const client = new GfsClient({ baseUrl: "https://gfs.test", gapMs: 0 })
    await Promise.all([client.get("/a"), client.get("/a")])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("leaves a gap between two requests, and none before a cached answer", async () => {
    const at: number[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        at.push(performance.now())
        return new Response("x")
      }),
    )
    const client = new GfsClient({ baseUrl: "https://gfs.test", gapMs: 200 })
    await Promise.all([client.get("/a"), client.get("/b"), client.get("/a")])
    expect(at).toHaveLength(2)
    expect((at[1] as number) - (at[0] as number)).toBeGreaterThanOrEqual(190)
  })

  it("names itself without anyone's contact details", async () => {
    const fetchMock = answer()
    vi.stubGlobal("fetch", fetchMock)
    await new GfsClient({ baseUrl: "https://gfs.test", gapMs: 0 }).get("/a")
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toEqual({
      "user-agent": "vfr-flight-planner-example",
    })
  })

  it("reads B4_GFS_BASE_URL when it asks", async () => {
    const fetchMock = answer()
    vi.stubGlobal("fetch", fetchMock)
    vi.stubEnv("B4_GFS_BASE_URL", "http://127.0.0.1:4050/")
    await new GfsClient().get("/a")
    expect(fetchMock.mock.calls[0]?.[0]).toBe("http://127.0.0.1:4050/a")
  })

  it("tells an hour that is not published from a server that fails, and keeps neither", async () => {
    const client = new GfsClient({ baseUrl: "https://gfs.test", gapMs: 0 })
    vi.stubGlobal("fetch", answer("", 404))
    await expect(client.get("/a")).rejects.toBeInstanceOf(GfsNotPublished)
    vi.stubGlobal("fetch", answer("", 503))
    await expect(client.get("/a")).rejects.toThrow("nomads.ncep.noaa.gov returned 503")
    vi.stubGlobal("fetch", answer())
    await expect(client.get("/a")).resolves.toHaveLength(1)
  })
})
