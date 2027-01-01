import { createServer } from "node:http"
import type { AddressInfo } from "node:net"

/*
 * A stand-in for the aviationweather.gov Data API, on this machine, in the
 * shapes the example's tools read. Every observation and forecast here is made
 * up for the post: no live weather is fetched. The winds aloft are an excerpt in
 * the real product's fixed columns.
 */

/** The moment every recorded run happens at, a Saturday morning. */
export const NOW = "2026-10-10T12:30:00.000Z"

/** What KRST's forecast says for the time the flight arrives. */
export type Arrival = "clear" | "gusts" | "stratus"

const ARRIVALS = {
  clear: {
    raw: "TAF KRST 101120Z 1012/1112 32008KT P6SM SKC",
    period: { wdir: 320, wspd: 8, visib: "6+", clouds: [{ cover: "SKC", base: null }] },
  },
  gusts: {
    raw: "TAF KRST 101120Z 1012/1112 32015G25KT P6SM SKC",
    period: { wdir: 320, wspd: 15, wgst: 25, visib: "6+", clouds: [{ cover: "SKC", base: null }] },
  },
  stratus: {
    raw: "TAF KRST 101120Z 1012/1112 32008KT P6SM SKC FM101400 33008KT 2SM BR OVC008",
    period: { wdir: 320, wspd: 8, visib: "6+", clouds: [{ cover: "SKC", base: null }] },
    from1400: { wdir: 330, wspd: 8, visib: 2, clouds: [{ cover: "OVC", base: 800 }] },
  },
} as const

const seconds = (iso: string) => Date.parse(iso) / 1000
const VALID = { from: seconds("2026-10-10T12:00:00Z"), to: seconds("2026-10-11T12:00:00Z") }
const CHANGE = seconds("2026-10-10T14:00:00Z")

/** The FAA's records for the two fields. Elevation is in meters, as the service sends it. */
const AIRPORTS: Readonly<Record<string, unknown>> = {
  KSTP: {
    icaoId: "KSTP",
    name: "ST PAUL/ST PAUL DOWNTOWN HOLMAN FLD",
    state: "MN",
    lat: 44.9346,
    lon: -93.0603,
    elev: 215,
    magdec: "00E",
  },
  KRST: {
    icaoId: "KRST",
    name: "ROCHESTER INTL",
    state: "MN",
    lat: 43.9083,
    lon: -92.49,
    elev: 401.4,
    magdec: "00E",
  },
}

/** Both fields are clear now, whatever the forecast says. */
const metar = (id: string) => ({
  icaoId: id,
  reportTime: "2026-10-10T12:00:00.000Z",
  wdir: 320,
  wspd: 8,
  visib: "10+",
  clouds: [{ cover: "CLR" }],
  fltCat: "VFR",
  rawOb: `METAR ${id} 101153Z 32008KT 10SM CLR 08/02 A3012`,
})

const taf = (id: string, arrival: Arrival) => {
  const forecast = id === "KRST" ? ARRIVALS[arrival] : ARRIVALS.clear
  const change = "from1400" in forecast ? forecast.from1400 : undefined
  return {
    icaoId: id,
    issueTime: "2026-10-10T11:20:00.000Z",
    validTimeFrom: VALID.from,
    validTimeTo: VALID.to,
    rawTAF: forecast.raw.replace("KRST", id),
    fcsts: [
      { timeFrom: VALID.from, timeTo: change ? CHANGE : VALID.to, ...forecast.period },
      ...(change ? [{ timeFrom: CHANGE, timeTo: VALID.to, fcstChange: "FM", ...change }] : []),
    ],
  }
}

/** One winds aloft product: 320 degrees at 20 knots over Minneapolis, both levels. */
const winds = (valid: string, forUse: string) =>
  [
    "DATA BASED ON 100600Z",
    `VALID ${valid}Z   FOR USE ${forUse}Z. TEMPS NEG ABV 24000`,
    "",
    "FT  3000    6000    9000   12000",
    "MSP 3220 3220+05 3125+01 3030-04",
  ].join("\n")
const WINDS: Readonly<Record<string, string>> = {
  "06": winds("101200", "0800-1500"),
  "12": winds("101800", "1500-0000"),
  "24": winds("110600", "0000-1200"),
}

/** Starts the stand-in. `unexpected` collects any request it doesn't know how to answer. */
export async function serveWeather() {
  let arrival: Arrival = "clear"
  const unexpected: string[] = []
  const answer = (url: URL): unknown => {
    const ids = (url.searchParams.get("ids") ?? "").split(",").filter((id) => id in AIRPORTS)
    switch (url.pathname) {
      case "/airport":
        return ids.map((id) => AIRPORTS[id])
      // Asked by area, for stations along the route: this route has none.
      case "/metar":
        return ids.map(metar)
      case "/taf":
        return ids.map((id) => taf(id, arrival))
      case "/gairmet":
      case "/airsigmet":
        return []
      case "/windtemp":
        return WINDS[url.searchParams.get("fcst") ?? ""]
      default:
        return undefined
    }
  }
  const server = createServer((request, response) => {
    const body = answer(new URL(request.url ?? "/", "http://127.0.0.1"))
    if (body === undefined) {
      unexpected.push(request.url ?? "")
      response.writeHead(404).end()
      return
    }
    response.end(typeof body === "string" ? body : JSON.stringify(body))
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    unexpected,
    /** What KRST's forecast says from now on. */
    forecast: (next: Arrival) => {
      arrival = next
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
}
