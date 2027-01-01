import type { B4ToolContext } from "@b4run/sdk"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { WINDS_PATH, windsGrib } from "../scripts/stub-winds.mjs"
import { awc } from "../src/lib/awc.ts"
import { gfs } from "../src/lib/gfs.ts"
import getAdvisories from "../src/tools/getAdvisories.ts"
import getMetar from "../src/tools/getMetar.ts"
import getTaf from "../src/tools/getTaf.ts"
import getWindsAloft from "../src/tools/getWindsAloft.ts"
import lookupAirport from "../src/tools/lookupAirport.ts"

const ctx = { signal: new AbortController().signal } as unknown as B4ToolContext
const json = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200 })

afterEach(() => {
  vi.unstubAllGlobals()
  // The tools share one client whose cache is keyed by URL; one test's stubbed
  // response must not answer the next test's request.
  awc.clearCache()
})

describe("lookupAirport", () => {
  it("returns the fields the planner needs from the FAA record", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json([
          {
            icaoId: "KSTP",
            name: "ST PAUL/ST PAUL DOWNTOWN HOLMAN FLD ",
            state: "MN",
            lat: 44.9346,
            lon: -93.0603,
            elev: 215, // meters
            magdec: "01E",
            freqs: "ATIS,118.35;LCL/P,119.1",
            runways: [{ id: "14/32", dimension: "6491x150", surface: "A", alignment: 146 }],
          },
        ]),
      ),
    )
    const airport = await lookupAirport({ id: "kstp" }, ctx)
    expect(airport).toEqual({
      id: "KSTP",
      name: "St Paul/St Paul Downtown Holman Fld",
      state: "MN",
      lat: 44.9346,
      lon: -93.0603,
      elevationFt: 705,
      magneticVariationDeg: 1,
      frequencies: [
        { name: "ATIS", mhz: "118.35" },
        { name: "LCL/P", mhz: "119.1" },
      ],
      runways: [{ id: "14/32", lengthFt: 6491, widthFt: 150, surface: "A", alignmentDeg: 146 }],
    })
  })
  it("reads west variation as negative and rejects an unknown id", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json([{ icaoId: "KRST", lat: 43.9, lon: -92.5, elev: 401, magdec: "02W", runways: [] }]),
      ),
    )
    const krst = await lookupAirport({ id: "KRST" }, ctx)
    expect(krst.magneticVariationDeg).toBe(-2)
    expect(krst.elevationFt).toBe(1316) // 401 m
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json([])),
    )
    await expect(lookupAirport({ id: "ZZZZ" }, ctx)).rejects.toThrow(/no airport record for ZZZZ/)
  })
})

describe("getMetar", () => {
  it("returns category, wind, visibility, ceiling and the raw text per station", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json([
          {
            icaoId: "KRST",
            reportTime: "2026-10-04T03:00:00.000Z",
            temp: 15.6,
            dewp: 9.4,
            wdir: 260,
            wspd: 11,
            visib: 9,
            altim: 1019.4,
            rawOb: "METAR KRST 040254Z 26011KT 9SM OVC085 16/09 A3010",
            clouds: [{ cover: "OVC", base: 8500 }],
            fltCat: "VFR",
          },
        ]),
      ),
    )
    const out = await getMetar({ ids: ["KRST"] }, ctx)
    expect(out).toEqual([
      {
        id: "KRST",
        observedAt: "2026-10-04T03:00:00.000Z",
        flightCategory: "VFR",
        windDirDeg: 260,
        windKt: 11,
        gustKt: null,
        visibilityMi: 9,
        ceilingFt: 8500,
        tempC: 15.6,
        dewpointC: 9.4,
        altimeterHpa: 1019.4,
        raw: "METAR KRST 040254Z 26011KT 9SM OVC085 16/09 A3010",
      },
    ])
  })
})

describe("getTaf", () => {
  it("decodes each forecast group to a UTC window and flight category", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json([
          {
            icaoId: "KDLH",
            issueTime: "2026-10-07T23:20:00.000Z",
            validTimeFrom: 1791417600, // 2026-10-08T00:00Z
            validTimeTo: 1791504000, // 2026-10-09T00:00Z
            rawTAF:
              "TAF KDLH 072320Z 0800/0824 32012KT P6SM VCSH SCT070 FM080200 31008KT P6SM SCT070 TEMPO 0816/0820 3SM -RA BKN025",
            fcsts: [
              {
                timeFrom: 1791417600,
                timeTo: 1791424800,
                fcstChange: null,
                wdir: 320,
                wspd: 12,
                visib: "6+",
                wxString: "VCSH",
                clouds: [{ cover: "SCT", base: 7000 }],
              },
              {
                timeFrom: 1791424800,
                timeTo: 1791504000,
                fcstChange: "FM",
                wdir: 310,
                wspd: 8,
                wgst: 18,
                visib: "6+",
                wxString: null,
                clouds: [{ cover: "SCT", base: 7000 }],
              },
              {
                timeFrom: 1791475200,
                timeTo: 1791489600,
                fcstChange: "TEMPO",
                wdir: null,
                visib: 3,
                wxString: "-RA",
                clouds: [{ cover: "BKN", base: 2500 }],
              },
            ],
          },
        ]),
      ),
    )
    const [taf] = await getTaf({ ids: ["kdlh"] }, ctx)
    expect(taf?.validFromUtc).toBe("2026-10-08T00:00:00.000Z")
    expect(taf?.periods).toEqual([
      {
        change: "BASE",
        fromUtc: "2026-10-08T00:00:00.000Z",
        toUtc: "2026-10-08T02:00:00.000Z",
        flightCategory: "VFR",
        visibilityMi: 6,
        windDirDeg: 320,
        windKt: 12,
        weather: "VCSH",
      },
      {
        change: "FM",
        fromUtc: "2026-10-08T02:00:00.000Z",
        toUtc: "2026-10-09T00:00:00.000Z",
        flightCategory: "VFR",
        visibilityMi: 6,
        windDirDeg: 310,
        windKt: 8,
        gustKt: 18,
      },
      {
        change: "TEMPO",
        fromUtc: "2026-10-08T16:00:00.000Z",
        toUtc: "2026-10-08T20:00:00.000Z",
        flightCategory: "MVFR",
        ceilingFt: 2500,
        visibilityMi: 3,
        weather: "-RA",
      },
    ])
  })
})

describe("getWindsAloft", () => {
  const serve = (
    now: string,
    airport = { icaoId: "KSTP", lat: 44.9346, lon: -93.0603, elev: 215 },
  ) => {
    vi.stubEnv("B4_GFS_BASE_URL", "https://gfs.test")
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date(now))
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = new URL(input)
        return url.pathname === WINDS_PATH
          ? new Response(windsGrib(url, { dirDegTrue: 320, speedKt: 20 }, 700))
          : json([airport])
      }),
    )
  }
  beforeEach(() => gfs.clearCache())
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })
  const flight = { waypoint: { id: "kstp" }, altitudeFt: 4500 }

  it("returns the wind over a waypoint from the forecast for the time asked about", async () => {
    serve("2026-10-08T13:00:00Z")
    expect(await getWindsAloft({ ...flight, validAtUtc: "2026-10-08T14:00:00Z" }, ctx)).toEqual({
      waypoint: "KSTP",
      station: "45.00N 93.00W",
      altitudeFt: 4500,
      validAtUtc: "2026-10-08T14:00:00Z",
      covered: true,
      basedOnUtc: "2026-10-08T06:00:00.000Z",
      forecastHours: 9,
      forUseFromUtc: "2026-10-08T13:30:00.000Z",
      forUseToUtc: "2026-10-08T16:30:00.000Z",
      wind: { dirDegTrue: 320, speedKt: 20, tempC: 5 },
    })
  })
  it("says so when the forecast does not reach the time yet", async () => {
    serve("2026-10-08T13:00:00Z")
    const out = await getWindsAloft({ ...flight, validAtUtc: "2026-10-10T14:00:00Z" }, ctx)
    expect(out.covered).toBe(false)
    expect(out.note).toMatch(/does not reach 2026-10-10T14:00:00Z yet.*preliminary/)
  })
  it("marks a time before the forecast starts uncovered", async () => {
    serve("2026-10-08T13:00:00Z")
    const out = await getWindsAloft({ ...flight, validAtUtc: "2026-10-08T01:00:00Z" }, ctx)
    expect(out).toMatchObject({ covered: false, forecastHours: 0 })
    expect(out.note).toMatch(/before the newest forecast starts, at 2026-10-08T06:00/)
  })
  it("names the level it used for an altitude below the forecast's", async () => {
    serve("2026-10-08T13:00:00Z")
    const out = await getWindsAloft(
      { ...flight, altitudeFt: 800, validAtUtc: "2026-10-08T14:00:00Z" },
      ctx,
    )
    expect(out.altitudeFt).toBeGreaterThan(800)
    expect(out.note).toMatch(/^Winds below [\d,]+ ft are not forecast there\.$/)
  })
  it("rejects a validAtUtc that is not an ISO UTC instant", async () => {
    serve("2026-10-08T13:00:00Z")
    for (const validAtUtc of ["1400Z", "in 11 hours", "2026-10-08T14:00:00-05:00"]) {
      await expect(getWindsAloft({ ...flight, validAtUtc }, ctx)).rejects.toThrow(
        /validAtUtc must be an ISO 8601 UTC instant/,
      )
    }
  })
})

describe("getAdvisories", () => {
  it("keeps advisories whose area touches the point, labelled by the product they came from", async () => {
    const inside = [
      { lat: "44.0", lon: "-94.0" },
      { lat: "46.0", lon: "-94.0" },
      { lat: "46.0", lon: "-92.0" },
      { lat: "44.0", lon: "-92.0" },
    ]
    const outside = [
      { lat: "35.0", lon: "-80.0" },
      { lat: "36.0", lon: "-80.0" },
      { lat: "36.0", lon: "-79.0" },
    ]
    const gairmet = [
      // The same G-AIRMET repeats per forecast hour.
      {
        hazard: "ICE",
        forecastHour: 0,
        validTime: "2026-10-04T03:00:00Z",
        expireTime: "2026-10-04T06:00:00Z",
        coords: inside,
      },
      {
        hazard: "ICE",
        forecastHour: 3,
        validTime: "2026-10-04T03:00:00Z",
        expireTime: "2026-10-04T06:00:00Z",
        coords: inside,
      },
      {
        hazard: "TURB-LO",
        forecastHour: 0,
        validTime: "2026-10-04T03:00:00Z",
        expireTime: "2026-10-04T06:00:00Z",
        coords: outside,
      },
    ]
    const airsigmet = [
      {
        hazard: "CONVECTIVE",
        severity: 1,
        validTimeFrom: 1791090000,
        validTimeTo: 1791097200,
        coords: [
          { lat: 44.5, lon: -93.5 },
          { lat: 45.5, lon: -92.5 },
          { lat: 44.5, lon: -92.5 },
        ],
        rawAirSigmet: "CONVECTIVE SIGMET 12C",
      },
    ]
    const fetchMock = vi.fn(async (url: string) =>
      json(
        url.includes("/gairmet?")
          ? gairmet
          : url.includes("/airsigmet?")
            ? airsigmet
            : url.includes("/airport?")
              ? [{ icaoId: "KSTP", lat: 44.9346, lon: -93.0603 }]
              : [],
      ),
    )
    vi.stubGlobal("fetch", fetchMock)
    const out = await getAdvisories({ waypoints: [{ id: "KSTP" }] }, ctx)
    expect(out).toEqual([
      {
        product: "G-AIRMET",
        hazard: "ICE",
        validFrom: "2026-10-04T03:00:00.000Z",
        validTo: "2026-10-04T06:00:00.000Z",
      },
      {
        product: "SIGMET",
        hazard: "CONVECTIVE",
        severity: "1",
        validFrom: "2026-10-04T05:00:00.000Z",
        validTo: "2026-10-04T07:00:00.000Z",
        raw: "CONVECTIVE SIGMET 12C",
      },
    ])
    expect(fetchMock.mock.calls.map(([url]) => String(url).split("?")[0])).toEqual([
      "https://aviationweather.gov/api/data/airport",
      "https://aviationweather.gov/api/data/gairmet",
      "https://aviationweather.gov/api/data/airsigmet",
    ])
  })

  it("normalizes the fields AWC sends as null, hundreds of feet, or epoch seconds", async () => {
    // Shapes copied from live AWC responses (2026-10-05): G-AIRMET altitudes are
    // hundreds of feet as strings ("040", "SFC"), absent fields are null, the
    // expiry is epoch seconds while validTime is ISO, and a freezing-level
    // contour is a LINE that carries `level` instead of base and top.
    const area = [
      { lat: 44.0, lon: -94.0 },
      { lat: 46.0, lon: -94.0 },
      { lat: 46.0, lon: -92.0 },
      { lat: 44.0, lon: -92.0 },
    ]
    const gairmet = [
      {
        hazard: "FZLVL",
        geometryType: "LINE",
        validTime: "2026-10-05T21:00:00.000Z",
        expireTime: 1791234000,
        severity: null,
        due_to: null,
        base: null,
        top: null,
        fzlbase: null,
        fzltop: null,
        level: "120",
        coords: area,
      },
      {
        hazard: "ICE",
        geometryType: "AREA",
        validTime: "2026-10-06T00:00:00.000Z",
        expireTime: 1791255600,
        severity: "MOD",
        due_to: "ICE",
        base: "040",
        top: "130",
        level: null,
        coords: area,
      },
      {
        hazard: "IFR",
        geometryType: "AREA",
        validTime: "2026-10-06T00:00:00.000Z",
        expireTime: 1791255600,
        severity: null,
        due_to: "CIG BLW 010 VIS BLW 3SM BR FG",
        base: "SFC",
        top: null,
        coords: area,
      },
    ]
    const airsigmet = [
      {
        airSigmetType: "AIRMET",
        hazard: "TURB",
        severity: null,
        validTimeFrom: 1791244500,
        validTimeTo: 1791251700,
        altitudeLow1: 18000,
        altitudeHi1: 31000,
        coords: area,
        rawAirSigmet: "AIRMET TANGO",
      },
    ]
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        json(
          url.includes("/gairmet?")
            ? gairmet
            : url.includes("/airsigmet?")
              ? airsigmet
              : url.includes("/airport?")
                ? [{ icaoId: "KSTP", lat: 44.9346, lon: -93.0603 }]
                : [],
        ),
      ),
    )
    const out = await getAdvisories({ waypoints: [{ id: "KSTP" }] }, ctx)
    expect(out).toEqual([
      {
        product: "G-AIRMET",
        hazard: "FZLVL",
        validFrom: "2026-10-05T21:00:00.000Z",
        validTo: "2026-10-05T21:00:00.000Z",
        freezingLevel: "12,000 ft",
      },
      {
        product: "G-AIRMET",
        hazard: "ICE",
        severity: "MOD",
        validFrom: "2026-10-06T00:00:00.000Z",
        validTo: "2026-10-06T03:00:00.000Z",
        base: "4,000 ft",
        top: "13,000 ft",
        cause: "ICE",
      },
      {
        product: "G-AIRMET",
        hazard: "IFR",
        validFrom: "2026-10-06T00:00:00.000Z",
        validTo: "2026-10-06T03:00:00.000Z",
        base: "surface",
        cause: "CIG BLW 010 VIS BLW 3SM BR FG",
      },
      {
        product: "AIRMET",
        hazard: "TURB",
        validFrom: "2026-10-05T23:55:00.000Z",
        validTo: "2026-10-06T01:55:00.000Z",
        base: "18,000 ft",
        top: "31,000 ft",
        raw: "AIRMET TANGO",
      },
    ])
    for (const advisory of out) {
      expect(Object.values(advisory)).not.toContain("null")
      expect(Object.values(advisory)).not.toContain("")
    }
  })

  it("names an identifier it cannot place, rather than checking nowhere", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json([])),
    )
    await expect(getAdvisories({ waypoints: [{ id: "KZZZ" }] }, ctx)).rejects.toThrow(
      "no airport or navaid record for KZZZ",
    )
  })
})
