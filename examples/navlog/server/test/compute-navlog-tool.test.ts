import type { B4ToolContext } from "@b4run/sdk"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { WINDS_PATH, windsGrib } from "../scripts/stub-winds.mjs"
import { BASELINE_AIRCRAFT } from "../src/lib/aircraft.ts"
import { awc } from "../src/lib/awc.ts"
import { legIntervals } from "../src/lib/forecast/build.ts"
import { gfs } from "../src/lib/gfs.ts"
import { computeNavlog as navlogOf } from "../src/lib/navlog.ts"
import computeNavlog, { type ComputeNavlogInput } from "../src/tools/computeNavlog.ts"
import resolveDeparture from "../src/tools/resolveDeparture.ts"

const json = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200 })

type Winds = Parameters<typeof windsGrib>[1]
/** 330° true everywhere, a knot for every thousand feet and 15 °C at sea level. */
const WINDS: Winds = (altitudeFt) => ({
  dirDegTrue: 330,
  speedKt: altitudeFt / 1000,
  tempC: 15 - altitudeFt / 500,
})
// 140° true at 60 kt: nearly on the nose of the 145° KPDX–KBDN course.
const HEADWIND = { dirDegTrue: 140, speedKt: 60 }
const CALM = { dirDegTrue: 0, speedKt: 0 }

const written = new Map<string, string>()
const ctx = {
  signal: undefined,
  threadId: "thread-compute",
  fs: {
    writeFile: async (path: string, content: string) => {
      written.set(path, content)
    },
  },
} as unknown as B4ToolContext
const KPDX = {
  id: "KPDX",
  kind: "airport" as const,
  lat: 45.5887,
  lon: -122.5969,
  elevationFt: 31,
  magneticVariationDeg: 16,
}
const KBDN = {
  id: "KBDN",
  kind: "airport" as const,
  lat: 44.0946,
  lon: -121.2002,
  elevationFt: 3458,
  magneticVariationDeg: 14,
}
const input: ComputeNavlogInput = {
  aircraft: { tailNumber: "N734ST", cruiseRpm: 2400, usableFuelGal: 50 },
  altitudeFt: 9500,
  departureTimeUtc: "2026-10-12T20:00:00Z",
  waypoints: [{ id: "KPDX" }, { id: "KBDN", kind: "airport" }],
  stations: ["KS33"],
}

/** The FAA records aviationweather.gov serves (`elev` in meters). */
const AIRPORTS = [
  { icaoId: "KPDX", lat: 45.5887, lon: -122.5969, elev: 9.4, magdec: "16E" },
  { icaoId: "KBDN", lat: 44.0946, lon: -121.2002, elev: 1054, magdec: "14E" },
  { icaoId: "1D7", lat: 44.3, lon: -121.3, elev: 900, magdec: "14E" },
  { icaoId: "KSLE", lat: 44.9095, lon: -123.0026, elev: 65.2, magdec: "16E" },
]
/** Where the METAR stations are: Madras is beside the course, Seattle is not. */
const STATIONS: Record<string, { lat: number; lon: number }> = {
  KS33: { lat: 44.67, lon: -121.155 },
  KSEA: { lat: 47.449, lon: -122.309 },
}

/** One forecast is used until 1930Z and the next from then. Calm air puts the mid-time before it. */
const DEPART_NEAR_1930 = "2026-10-12T18:45:00Z"
const epoch = (iso: string): number => Date.parse(iso) / 1000

interface StubWeather {
  /** Extra METARs by id, with their flight category; KPDX, KS33 and KBDN are VFR. */
  readonly metars?: Readonly<Record<string, string>>
  /** Extra TAFs by id, one period covering the flight in that category. */
  readonly tafs?: Readonly<Record<string, "VFR" | "MVFR">>
  /** The airsigmet product's records. */
  readonly airsigmet?: readonly unknown[]
  /** The winds server answers with this HTTP status instead of a forecast. */
  readonly windsStatus?: number
}

const TAF_VISIB = { VFR: { visib: "6+", clouds: [] }, MVFR: { visib: "4", clouds: [] } }

function stub(winds: Winds, weather: StubWeather = {}) {
  const fetchMock = vi.fn(async (url: string) => {
    const u = new URL(url)
    const p = u.pathname.split("/").at(-1)
    if (p === "airport") {
      return json(AIRPORTS.filter((airport) => airport.icaoId === u.searchParams.get("ids")))
    }
    if (u.pathname === WINDS_PATH) {
      const status = weather.windsStatus ?? 200
      return new Response(status === 200 ? windsGrib(u, winds) : "", { status })
    }
    if (p === "metar") {
      const cats: Record<string, string> = {
        KPDX: "VFR",
        KS33: "VFR",
        KBDN: "VFR",
        ...weather.metars,
      }
      return json(
        Object.entries(cats).map(([id, fltCat]) => ({
          icaoId: id,
          ...STATIONS[id],
          rawOb: `METAR ${id} 121815Z 33006KT 10SM CLR`,
          fltCat,
          reportTime: "2026-10-12T18:15:00.000Z",
        })),
      )
    }
    if (p === "taf") {
      const cats: Record<string, "VFR" | "MVFR"> = { KPDX: "VFR", KBDN: "VFR", ...weather.tafs }
      return json(
        Object.entries(cats).map(([id, cat]) => ({
          icaoId: id,
          rawTAF: `TAF ${id}`,
          validTimeFrom: epoch("2026-10-12T18:00:00Z"),
          validTimeTo: epoch("2026-10-13T18:00:00Z"),
          fcsts: [
            {
              timeFrom: epoch("2026-10-12T18:00:00Z"),
              timeTo: epoch("2026-10-13T18:00:00Z"),
              ...TAF_VISIB[cat],
            },
          ],
        })),
      )
    }
    if (p === "airsigmet") return json(weather.airsigmet ?? [])
    return json([])
  })
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

beforeEach(() => {
  awc.clearCache()
  gfs.clearCache()
  vi.stubEnv("B4_GFS_BASE_URL", "https://gfs.test")
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-10-12T18:30:00Z"))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  awc.clearCache()
})

describe("computeNavlog tool", () => {
  it("takes no winds, uses the forecast at each leg's time, and returns the forecast", async () => {
    stub(WINDS)
    const out = await computeNavlog(input, ctx)
    expect(out.forecast.winds).toHaveLength(1)
    expect(out.forecast.winds[0]).toMatchObject({
      leg: 1,
      station: "44.75N 122.00W",
      altitudeFt: 9500,
      forUseFromUtc: "2026-10-12T19:30:00.000Z",
      forUseToUtc: "2026-10-12T22:30:00.000Z",
      covered: true,
    })
    expect(out.legs.at(-1)?.wind).toEqual({
      dir: out.forecast.winds[0]?.dirDegTrue,
      kt: out.forecast.winds[0]?.speedKt,
    })
    expect(out.forecast.coverage.preliminary).toBe(false)
    expect(out.forecast.airports.map((a) => a.id)).toEqual(["KPDX", "KS33", "KBDN"])
  })

  it("interpolates the winds at a cruise altitude between two levels", async () => {
    stub(WINDS)
    const out = await computeNavlog({ ...input, altitudeFt: 9000 }, ctx)
    expect(out.forecast.winds[0]).toMatchObject({ dirDegTrue: 330, speedKt: 9, tempC: -3 })
  })

  it("resolves a bare clock-time departure once, so both passes use the same instant", async () => {
    stub(WINDS)
    const out = await computeNavlog({ ...input, departureTimeUtc: "2000Z" }, ctx)
    expect(out.departureTimeUtc).toBe("2026-10-12T20:00:00.000Z")
  })

  it("marks a leg flown past the winds forecast uncovered and the forecast preliminary", async () => {
    stub(WINDS)
    const out = await computeNavlog({ ...input, departureTimeUtc: "2026-10-14T01:00:00Z" }, ctx)
    expect(out.forecast.winds[0]).toMatchObject({ covered: false })
    expect(out.forecast.coverage.preliminary).toBe(true)
  })

  it("re-picks a leg's forecast when the forecast winds push its mid-time into the next one", async () => {
    stub(HEADWIND)
    const midOn = (wind: { dirDegTrue: number; speedKt: number }) =>
      legIntervals(
        navlogOf({
          aircraft: BASELINE_AIRCRAFT,
          altitudeFt: 9500,
          departureTimeUtc: DEPART_NEAR_1930,
          waypoints: [KPDX, KBDN],
          winds: [wind],
        }),
      )[0]?.midMs ?? Number.NaN
    expect(midOn(CALM)).toBeLessThan(Date.parse("2026-10-12T19:30:00Z"))
    expect(midOn(HEADWIND)).toBeGreaterThan(Date.parse("2026-10-12T19:30:00Z"))
    const out = await computeNavlog({ ...input, departureTimeUtc: DEPART_NEAR_1930 }, ctx)
    expect(out.forecast.winds[0]).toMatchObject({
      forUseFromUtc: "2026-10-12T19:30:00.000Z",
      forUseToUtc: "2026-10-12T22:30:00.000Z",
      ...HEADWIND,
    })
    expect(out.legs.every((row) => row.wind.dir === 140 && row.wind.kt === 60)).toBe(true)
    expect(out.forecast.notes.some((n) => n.startsWith("Winds for leg"))).toBe(false)
  })

  it("settles for the last winds and notes it when the timing never agrees with the forecast", async () => {
    // The early headwind pushes the mid-time past 1930Z; the later calm pulls it back.
    stub((_altitudeFt, validAtUtc) => (validAtUtc < "2026-10-12T20" ? HEADWIND : CALM))
    const out = await computeNavlog({ ...input, departureTimeUtc: DEPART_NEAR_1930 }, ctx)
    const wind = out.forecast.winds[0]
    // The winds listed are the ones the navlog was flown on.
    expect(out.legs.every((row) => row.wind.kt === wind?.speedKt)).toBe(true)
    expect(out.forecast.notes).toContainEqual(
      expect.stringMatching(
        /^Winds for leg 1 are from the forecast for use \d{4}Z–\d{4}Z, but flown on those winds the leg's mid-time, \d{4}Z, falls in the one for use \d{4}Z–\d{4}Z\.$/,
      ),
    )
  })

  it("fetches and places a via airport en route, timed at the end of the leg arriving there", async () => {
    const fetchMock = stub(WINDS, { metars: { KSLE: "MVFR" }, tafs: { KSLE: "MVFR" } })
    const out = await computeNavlog(
      {
        ...input,
        waypoints: [{ id: "KPDX" }, { id: "KSLE" }, { id: "KBDN" }],
        // findRouteStations drops route ids, so the via airport is not among them.
        stations: ["KS33"],
      },
      ctx,
    )
    const metarIds = fetchMock.mock.calls
      .map(([url]) => new URL(url as string))
      .find((u) => u.pathname.endsWith("/metar"))
      ?.searchParams.get("ids")
    expect(metarIds?.split(",")).toContain("KSLE")
    expect(out.forecast.winds.map((w) => w.leg)).toEqual([1, 2])
    expect(out.forecast.airports.map((a) => [a.id, a.role])).toEqual([
      ["KPDX", "origin"],
      ["KSLE", "en-route"],
      ["KS33", "en-route"],
      ["KBDN", "destination"],
    ])
    const toSalem = out.legs.filter((row) => row.to === "KSLE")
    const salem = out.forecast.airports[1]
    expect(salem).toMatchObject({
      metar: { raw: "METAR KSLE 121815Z 33006KT 10SM CLR", category: "MVFR" },
      taf: { raw: "TAF KSLE" },
      categoryAtTime: "MVFR",
      alongNm: Math.round(toSalem.reduce((nm, row) => nm + row.distanceNm, 0)),
      atUtc: new Date(Date.parse(toSalem.at(-1)?.etaUtc ?? "")).toISOString(),
    })
    expect(out.forecast.verdictFloor.level).toBe("CAUTION")
    expect(out.forecast.verdictFloor.reasons).toContain("KSLE MVFR en route")
  })

  it("lists a via airport once when findRouteStations also returned it", async () => {
    stub(WINDS, { metars: { KSLE: "VFR" } })
    const out = await computeNavlog(
      {
        ...input,
        waypoints: [{ id: "KPDX" }, { id: "KSLE" }, { id: "KBDN" }],
        stations: ["KSLE", "KS33"],
      },
      ctx,
    )
    const salem = out.forecast.airports.filter((a) => a.id === "KSLE")
    expect(salem).toHaveLength(1)
    // The waypoint's own distance, not the corridor station's.
    const toSalem = out.legs.filter((row) => row.to === "KSLE")
    expect(salem[0]?.alongNm).toBe(Math.round(toSalem.reduce((nm, row) => nm + row.distanceNm, 0)))
  })

  it("fails when there are no winds, and remembers no navlog to file", async () => {
    const threadId = "no-winds"
    for (const windsStatus of [404, 503]) {
      stub(WINDS, { windsStatus })
      written.clear()
      await expect(
        computeNavlog(input, { ...ctx, threadId } as unknown as B4ToolContext),
      ).rejects.toThrow(/^no winds-aloft forecast is available.*calm air was not assumed/)
      expect(written.size).toBe(0)
    }
  })

  it("finds an advisory whose area touches only the middle of a leg", async () => {
    // A small SIGMET around the KPDX–KBDN midpoint, more than half a degree from either end.
    const box = [
      { lat: 44.74, lon: -122.0 },
      { lat: 44.94, lon: -122.0 },
      { lat: 44.94, lon: -121.8 },
      { lat: 44.74, lon: -121.8 },
    ]
    stub(WINDS, {
      airsigmet: [
        {
          airSigmetType: "SIGMET",
          hazard: "TURB",
          validTimeFrom: epoch("2026-10-12T18:00:00Z"),
          validTimeTo: epoch("2026-10-13T00:00:00Z"),
          coords: box,
        },
      ],
    })
    const out = await computeNavlog(input, ctx)
    expect(out.forecast.advisories.map((a) => [a.product, a.hazard])).toEqual([["SIGMET", "TURB"]])
  })

  it("looks up every position, elevation and variation itself", async () => {
    stub(WINDS)
    const out = await computeNavlog(input, ctx)
    expect(out.waypoints).toEqual([KPDX, KBDN])
  })

  it("names an airport or navaid it has no record of", async () => {
    stub(WINDS)
    const to = (id: string, kind?: "airport" | "navaid") =>
      computeNavlog({ ...input, waypoints: [{ id: "KPDX" }, { id, ...(kind && { kind }) }] }, ctx)
    await expect(to("KZZZ")).rejects.toThrow("no airport or navaid record for KZZZ")
    await expect(to("KZZZ", "airport")).rejects.toThrow("no airport record for KZZZ")
  })

  it("leaves out a station with no METAR, and notes it", async () => {
    stub(WINDS)
    const out = await computeNavlog({ ...input, stations: ["KXXX", "KS33"] }, ctx)
    expect(out.forecast.airports.map(({ id }) => id)).toEqual(["KPDX", "KS33", "KBDN"])
    expect(out.forecast.notes).toContain(
      "KXXX has no METAR now, so it is left out of the route's weather.",
    )
  })

  it("returns the navlog when the workspace cannot be written, and notes it", async () => {
    stub(WINDS)
    const readOnly = {
      ...ctx,
      fs: { writeFile: async () => Promise.reject(new Error("EROFS")) },
    } as unknown as B4ToolContext
    const out = await computeNavlog(input, readOnly)
    expect(out.navlogId).toMatch(/^KPDX-KBDN-/)
    expect(out.forecast.notes).toContain("The navlog table could not be saved to the workspace.")
  })

  it("refuses a route too long for the approval card, before any request", async () => {
    const fetchMock = stub(WINDS)
    const waypoints = ["KPDX", "AAA", "BBB", "CCC", "DDD", "EEE", "KBDN"].map((id) => ({ id }))
    await expect(computeNavlog({ ...input, waypoints }, ctx)).rejects.toThrow(
      /up to 4 points between its ends.*this one has 5/,
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("refuses fuel and people a 172N cannot carry", async () => {
    stub(WINDS)
    for (const usableFuelGal of [0, 51, Number.NaN]) {
      await expect(computeNavlog({ ...input, aircraft: { usableFuelGal } }, ctx)).rejects.toThrow(
        /usable fuel must be more than 0 and at most 50 gal/,
      )
    }
    for (const personsOnBoard of [0, 5, 1.5]) {
      await expect(computeNavlog({ ...input, personsOnBoard }, ctx)).rejects.toThrow(
        /whole number from 1 to 4/,
      )
    }
  })

  it("notes a flight that can be planned but not filed", async () => {
    stub(WINDS)
    const out = await computeNavlog({ ...input, waypoints: [{ id: "KPDX" }, { id: "1D7" }] }, ctx)
    expect(out.forecast.notes).toContainEqual(
      expect.stringMatching(
        /^This flight can be planned but cannot be filed: item 16 must be a four-character location id and an elapsed time, got "1D7\d{4}"\.$/,
      ),
    )
    expect((await computeNavlog(input, ctx)).forecast.notes.join()).not.toContain("cannot be filed")
  })

  it("does not turn a departure that has just passed into tomorrow's", async () => {
    stub(WINDS)
    vi.setSystemTime(new Date("2026-10-12T19:59:00Z"))
    const sameHour = { ...ctx, threadId: "just-passed" } as B4ToolContext
    await resolveDeparture({ departure: "2000Z" }, sameHour)
    vi.setSystemTime(new Date("2026-10-12T20:01:00Z"))
    const late = { ...input, departureTimeUtc: "2000Z" }
    await expect(computeNavlog(late, sameHour)).rejects.toThrow(
      /2026-10-12T20:00:00.000Z, has passed; call resolveDeparture/,
    )
    await resolveDeparture({ departure: "2000Z" }, sameHour)
    expect((await computeNavlog(late, sameHour)).departureTimeUtc).toBe("2026-10-13T20:00:00.000Z")
  })

  it("refuses a station that is not en route", async () => {
    stub(WINDS, { metars: { KSEA: "VFR" } })
    await expect(computeNavlog({ ...input, stations: ["KSEA"] }, ctx)).rejects.toThrow(
      /KSEA is \d+ nm off the course, not en route/,
    )
  })

  it("fills in the demo aircraft for what the pilot did not say", async () => {
    stub(WINDS)
    const aircraft = { tailNumber: "N738ZU", usableFuelGal: 40 }
    const out = await computeNavlog({ ...input, aircraft }, ctx)
    expect(out.aircraft).toMatchObject({ ...aircraft, cruiseRpm: 2400 })
    const { aircraft: _none, ...unsaid } = input
    expect((await computeNavlog(unsaid, ctx)).aircraft).toMatchObject(BASELINE_AIRCRAFT)
  })

  it("flies the day resolveDeparture gave the pilot's words, however long the conversation runs", async () => {
    stub(WINDS)
    vi.setSystemTime(new Date("2026-10-12T01:00:00Z"))
    const resolved = await resolveDeparture({ departure: "tomorrow 1400Z" }, ctx)
    expect(resolved.departureUtc).toBe("2026-10-12T14:00:00.000Z")
    // Read again two hours later, "tomorrow 1400Z" would be the 13th.
    vi.setSystemTime(new Date("2026-10-12T03:00:00Z"))
    const words = { ...input, departureTimeUtc: "Tomorrow 1400Z" }
    expect((await computeNavlog(words, ctx)).departureTimeUtc).toBe(resolved.departureUtc)
    const elsewhere = { ...ctx, threadId: "another-thread" } as B4ToolContext
    expect((await computeNavlog(words, elsewhere)).departureTimeUtc).toBe(
      "2026-10-13T14:00:00.000Z",
    )
  })

  it("saves the computed navlog as a table in the workspace", async () => {
    stub(WINDS)
    const out = await computeNavlog(input, ctx)
    const report = written.get("reports/KPDX-KBDN.md")
    for (const leg of out.legs) {
      expect(report).toContain(
        `| ${leg.from} | ${leg.to} | ${leg.segment} | ${leg.magneticHeading} | ${leg.groundspeedKt} | ${leg.distanceNm} | ${leg.eteMin} | ${leg.fuelGal} | ${leg.fuelRemainingGal} |`,
      )
    }
    expect(report).toContain(`Totals: ${out.totals.distanceNm} nm, ${out.totals.eteMin} min`)
  })
})
