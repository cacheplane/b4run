import { readFileSync } from "node:fs"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { WINDS_PATH, windsGrib } from "../scripts/stub-winds.mjs"
import {
  cruiseWind,
  cruiseWindNote,
  fetchWinds,
  windsPath,
  windsWindow,
} from "../src/lib/forecast/winds.ts"
import { gfs } from "../src/lib/gfs.ts"
import { interpolateWind, parseWindsGrid, type WindLevel, windAt } from "../src/lib/winds-aloft.ts"

const KSTP = { lat: 44.9346, lon: -93.0603 }
const KRST = { lat: 43.9083, lon: -92.49 }
const iso = (ms: number) => new Date(ms).toISOString()

/** A response captured from NOMADS, with its URL and when it was fetched. */
const capture = (name: string): { readonly url: string; readonly bytes: Uint8Array } => {
  const { url, base64 } = JSON.parse(
    readFileSync(new URL(`./fixtures/winds/${name}.json`, import.meta.url), "utf8"),
  )
  return { url, bytes: new Uint8Array(Buffer.from(base64, "base64")) }
}

describe("winds from captured GFS forecasts", () => {
  it("gives the wind and temperature at a cruise altitude over the nearest grid point", () => {
    const grid = parseWindsGrid(capture("kstp-krst-f015").bytes)
    const middle = { lat: 44.42145, lon: -92.77515 }
    expect(cruiseWind(grid, middle, 4500)).toEqual({
      station: "44.50N 92.75W",
      levelFt: 4500,
      wind: { dirDegTrue: 96, speedKt: 3, tempC: 3 },
      fallback: null,
    })
    expect(cruiseWind(grid, middle, 9500).wind).toEqual({
      dirDegTrue: 322,
      speedKt: 12,
      tempC: -1,
    })
  })

  it("agrees with the weather balloon launched at Buffalo when the model run started", () => {
    // Read from the NWS sounding for BUF, 2027-01-01 0000Z, at the same heights.
    const balloon = [
      { altitudeFt: 3000, dirDegTrue: 245, speedKt: 17, tempC: -1 },
      { altitudeFt: 6000, dirDegTrue: 260, speedKt: 19, tempC: -6 },
      { altitudeFt: 9000, dirDegTrue: 255, speedKt: 21, tempC: -13 },
      { altitudeFt: 12000, dirDegTrue: 285, speedKt: 20, tempC: -19 },
    ]
    const grid = parseWindsGrid(capture("buffalo-f000").bytes)
    for (const { altitudeFt, ...measured } of balloon) {
      const { wind } = cruiseWind(grid, { lat: 42.93, lon: -78.73 }, altitudeFt)
      expect(Math.abs(wind.dirDegTrue - measured.dirDegTrue)).toBeLessThanOrEqual(15)
      expect(Math.abs(wind.speedKt - measured.speedKt)).toBeLessThanOrEqual(3)
      expect(Math.abs(wind.tempC - measured.tempC)).toBeLessThanOrEqual(1)
    }
  })

  it("leaves out the levels under the mountains, and says which wind it used instead", () => {
    const grid = parseWindsGrid(capture("denver-eagle-f015").bytes)
    const eagle = { lat: 39.6426, lon: -106.9177 }
    const low = cruiseWind(grid, eagle, 6500)
    expect(low).toMatchObject({ station: "39.75N 107.00W", levelFt: 8219, fallback: "below" })
    expect(cruiseWindNote(2, low)).toBe(
      "Winds below 8,219 ft are not forecast at 39.75N 107.00W; leg 2 uses the 8,219 ft wind there",
    )
    const over = cruiseWind(grid, eagle, 17500)
    expect(cruiseWindNote(2, over)).toMatch(
      /^Winds above [\d,]+ ft are not requested at 39\.75N 107\.00W; leg 2 uses the [\d,]+ ft wind there$/,
    )
    const high = cruiseWind(grid, eagle, 12000)
    expect(high).toMatchObject({ levelFt: 12000, fallback: null })
    expect(cruiseWindNote(2, high)).toBeNull()
  })

  it("asks for the forecast the way the captured one was asked for", () => {
    const { url } = capture("kstp-krst-f015")
    expect(`https://nomads.ncep.noaa.gov${windsPath(Date.UTC(2027, 0, 1), 15, [KSTP, KRST])}`).toBe(
      url,
    )
  })

  it("asks for the narrow band across Greenwich, and reads it back on both sides", () => {
    const edges = (path: string) => {
      const { searchParams } = new URL(path, "https://gfs.test")
      return [searchParams.get("leftlon"), searchParams.get("rightlon")]
    }
    const london = { lat: 51.5, lon: -0.45 }
    const calais = { lat: 50.96, lon: 1.95 }
    const path = windsPath(Date.UTC(2027, 0, 1), 15, [london, calais])
    expect(edges(path)).toEqual(["-1", "2"])
    const url = new URL(path, "https://gfs.test")
    const grid = parseWindsGrid(windsGrib(url, { dirDegTrue: 320, speedKt: 20 }))
    expect(cruiseWind(grid, london, 4500).station).toBe("51.50N 0.50W")
    expect(cruiseWind(grid, calais, 4500).station).toBe("51.00N 2.00E")
    // Across the date line the band counted from 0 to 360 is the narrow one.
    const dateLine = [179.5, -179.5].map((lon) => ({ lat: 10.5, lon }))
    expect(edges(windsPath(0, 0, dateLine))).toEqual(["179", "181"])
  })

  it("throws when a level is missing rather than planning without it", () => {
    const url = new URL(capture("kstp-krst-f015").url)
    url.searchParams.delete("lev_850_mb")
    const partial = windsGrib(url, { dirDegTrue: 320, speedKt: 20 })
    expect(() => parseWindsGrid(partial)).toThrow("no field 3.5 at level 85000")
  })
})

describe("interpolateWind", () => {
  const level = (altitudeFt: number, eastKt: number, northKt: number): WindLevel => ({
    altitudeFt,
    eastKt,
    northKt,
    tempC: altitudeFt / -1000,
  })
  const levels = [level(2000, 0, -20), level(4000, -20, 0)]
  it("blends the components, so a turning wind is not averaged through the wrong side", () => {
    // From the north at 20 below, from the east at 20 above: northeast, and lighter.
    expect(interpolateWind(levels, 3000)).toEqual({ dirDegTrue: 45, speedKt: 14, tempC: -3 })
    expect(interpolateWind(levels, 2000)).toEqual({ dirDegTrue: 360, speedKt: 20, tempC: -2 })
    expect(interpolateWind(levels, 4000)).toEqual({ dirDegTrue: 90, speedKt: 20, tempC: -4 })
  })
  it("reads north as 360, and 0 only when it is calm", () => {
    expect(windAt(level(0, 0.05, -20))).toMatchObject({ dirDegTrue: 360, speedKt: 20 })
    expect(windAt(level(0, 0, -0.4))).toMatchObject({ dirDegTrue: 0, speedKt: 0 })
  })
  it("has no answer outside the levels", () => {
    expect(interpolateWind(levels, 1999)).toBeNull()
    expect(interpolateWind(levels, 4001)).toBeNull()
    expect(interpolateWind([], 3000)).toBeNull()
  })
})

describe("windsWindow", () => {
  it("always reaches a flight in the next 24 hours", () => {
    const day = Date.UTC(2026, 9, 31)
    for (let minute = 0; minute < 24 * 60; minute += 10) {
      const now = day + minute * 60_000
      const { fromMs, toMs } = windsWindow(now)
      expect(fromMs).toBeLessThanOrEqual(now - 5 * 3_600_000)
      expect(toMs).toBeGreaterThan(now + 24 * 3_600_000)
    }
  })
})

describe("fetchWinds", () => {
  const now = Date.parse("2026-10-08T13:00:00Z")
  const departure = Date.parse("2026-10-08T14:00:00Z")
  const serve = (status: (run: string) => number) => {
    const fetchMock = vi.fn(async (input: string) => {
      const url = new URL(input)
      expect(url.pathname).toBe(WINDS_PATH)
      const code = status(url.searchParams.get("dir") ?? "")
      const body = code === 200 ? windsGrib(url, { dirDegTrue: 320, speedKt: 20 }) : ""
      return new Response(body, { status: code })
    })
    vi.stubGlobal("fetch", fetchMock)
    return fetchMock
  }
  beforeEach(() => {
    vi.stubEnv("B4_GFS_BASE_URL", "https://gfs.test")
    gfs.clearCache()
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it("takes the step nearest the time, from the newest run on the server", async () => {
    serve(() => 200)
    const winds = await fetchWinds([KSTP, KRST], departure, now)
    expect(iso(winds.grid.runMs)).toBe("2026-10-08T06:00:00.000Z")
    expect(iso(winds.grid.validMs)).toBe("2026-10-08T15:00:00.000Z")
    expect(winds.forecastHours).toBe(9)
    expect([iso(winds.use.fromMs), iso(winds.use.toMs)]).toEqual([
      "2026-10-08T13:30:00.000Z",
      "2026-10-08T16:30:00.000Z",
    ])
    expect(cruiseWind(winds.grid, KSTP, 4500).wind).toEqual({
      dirDegTrue: 320,
      speedKt: 20,
      tempC: 5,
    })
  })

  it("uses the run before while the newest is not published", async () => {
    serve((run) => (run.endsWith("/06/atmos") ? 404 : 200))
    const winds = await fetchWinds([KSTP], departure, now)
    expect(iso(winds.grid.runMs)).toBe("2026-10-08T00:00:00.000Z")
    expect(iso(winds.grid.validMs)).toBe("2026-10-08T15:00:00.000Z")
    expect(winds.forecastHours).toBe(15)
  })

  it("stops at the end of the window for a later time", async () => {
    serve(() => 200)
    const winds = await fetchWinds([KSTP], now + 72 * 3_600_000, now)
    expect(winds.forecastHours).toBe(36)
  })

  it("fails in words when no run is published or the server fails, and never with calm air", async () => {
    const missing = serve(() => 404)
    await expect(fetchWinds([KSTP], departure, now)).rejects.toThrow(
      /^no winds-aloft forecast is available \(NOAA GFS: none of the last 3 model runs is published.*calm air was not assumed/,
    )
    expect(missing).toHaveBeenCalledTimes(3)
    const down = serve(() => 503)
    await expect(fetchWinds([KSTP], departure, now)).rejects.toThrow(
      /NOAA GFS: nomads.ncep.noaa.gov returned 503/,
    )
    // A server in trouble is not asked again for the older runs.
    expect(down).toHaveBeenCalledTimes(1)
  })

  it("asks again after an answer that is not a forecast, instead of keeping it", async () => {
    const page = vi.fn(async () => new Response("<html>Maintenance</html>"))
    vi.stubGlobal("fetch", page)
    await expect(fetchWinds([KSTP], departure, now)).rejects.toThrow(/unsupported GRIB2 data/)
    serve(() => 200)
    await expect(fetchWinds([KSTP], departure, now)).resolves.toMatchObject({ forecastHours: 9 })
  })

  it("fails on an answer that is not a forecast", async () => {
    vi.stubGlobal("fetch", async () => new Response("<html>Maintenance</html>"))
    await expect(fetchWinds([KSTP], departure, now)).rejects.toThrow(
      /no winds-aloft forecast is available \(NOAA GFS: unsupported GRIB2 data/,
    )
  })
})
