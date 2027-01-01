import { createHash } from "node:crypto"
import { script } from "../../../packages/testing/dist/index.js"

/**
 * The deterministic navlog demo: the two prompts, every scripted model turn
 * (aimock) and the weather the loopback AWC stub serves, all derived from one
 * clock reading.
 *
 * Why a clock: the prompt says "1400Z", which the route's `resolveDeparture`
 * tool resolves to its next occurrence from the wall clock. Every later value
 * that carries the date (computeNavlog's departure and the forecast it
 * computes, the flight plan's DOF, the brief) must agree with what that tool
 * returns during the capture, so the scenario is built from `now`, not frozen.
 * Only the date moves: the departure is always 1400Z, so the navlog's numbers
 * never change.
 *
 * Nothing here runs the template's TypeScript. The navlog numbers and the
 * flight plan's fixed items are the values the template's `computeNavlog`
 * returns for `navlogInput` (`lib/navlog.ts`, `lib/fpl.ts`); `demo.test.mjs`
 * recomputes them from the template sources (through tsx) for clocks either
 * side of 1400Z and across month and year ends, so a template change that moves
 * a number fails the test rather than the video.
 *
 * One clock, built once. The capture must call `demoScenario({ now })` once and
 * pass that same `now` to `startAwcStub({ now })` and the scenario's
 * `fixtures` to aimock: the stub's METAR, TAF and FB times, the forecast
 * computeNavlog builds from them and the scripted brief that cites them are
 * all derived from it.
 *
 * Two ways the scenario goes stale while a capture runs:
 *
 * - The 1400Z straddle. The scenario resolves "1400Z" at build time; the live
 *   `resolveDeparture` resolves it again from the wall clock when the run
 *   reaches it. If 1400Z passes in between, the tool returns tomorrow and every
 *   scripted date is a day early. `assertScenarioCurrent(scenario)` throws in
 *   that case; the capture calls it right before it sends the prompt, and a
 *   capture should not start in the minutes before 1400Z.
 * - hoursAhead drift. `hoursAhead` is the resolveDeparture result to a tenth
 *   of an hour as of build time, while the live tool computes it when it runs,
 *   so a run that starts minutes after the build can show a value 0.1 h lower
 *   in the resolveDeparture step. No scripted input quotes it, and it changes
 *   no verdict, coverage or number; it is the one value that is allowed to lag.
 */

// The Workbench titles a thread with its first message cut to 80 characters,
// and the capture finds the thread, its rail row and its heading by that title,
// so the prompt must fit whole. It states the aircraft fact the route
// remembers: the tail number and long-range tanks (50 gal usable, as the
// route's aircraft baseline gives for long-range tanks), so the scripted
// `remember` call and the tail number in the brief come from what the pilot
// said, which overrides the baseline's N734ST.
export const DEMO_PROMPT =
  "Plan a VFR flight KSTP to KRST at 4500 ft, 1400Z. N738ZU has long-range tanks."

/** The second turn: the route files only when the pilot asks. */
export const DEMO_FILE_PROMPT = "File the flight plan."

const HOUR_MS = 60 * 60_000
const DAY_MS = 24 * HOUR_MS
const DEPARTURE_HOUR_UTC = 14
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

const BASELINE_PATH = "aircraft/c172n.md"
const PROFILE_QUERY = "pilot aircraft overrides and preferences"
const AIRCRAFT = Object.freeze({ tailNumber: "N738ZU", cruiseRpm: 2400, usableFuelGal: 50 })
const ALTITUDE_FT = 4500

/**
 * The FAA airport records the stub serves (`elev` in meters, as AWC sends
 * it). KSTP is the template test's sample record; the variation is zero at
 * both ends, as in the scaffold eval.
 */
const AIRPORT_RECORDS = Object.freeze({
  KSTP: Object.freeze({
    icaoId: "KSTP",
    name: "ST PAUL/ST PAUL DOWNTOWN HOLMAN FLD ",
    state: "MN",
    lat: 44.9346,
    lon: -93.0603,
    elev: 215,
    magdec: "00E",
    freqs: "ATIS,118.35;LCL/P,119.1",
    runways: [{ id: "14/32", dimension: "6491x150", surface: "A", alignment: 146 }],
  }),
  KRST: Object.freeze({
    icaoId: "KRST",
    name: "ROCHESTER INTL",
    state: "MN",
    lat: 43.9083,
    lon: -92.49,
    elev: 401,
    magdec: "00E",
    runways: [
      { id: "02/20", dimension: "9033x150", surface: "C", alignment: 23 },
      { id: "13/31", dimension: "7301x150", surface: "C", alignment: 136 },
    ],
  }),
  // Not on the scripted route: the scaffold's eval plans a flight through it.
  KOWA: Object.freeze({
    icaoId: "KOWA",
    name: "OWATONNA DEGNER RGNL",
    state: "MN",
    lat: 44.1234,
    lon: -93.2606,
    elev: 350,
    magdec: "00E",
    runways: [{ id: "12/30", dimension: "5500x100", surface: "C", alignment: 124 }],
  }),
})
const ROUTE = ["KSTP", "KRST"]

/** What lookupAirport returns for each record, as computeNavlog's waypoints. */
const WAYPOINTS = Object.freeze(
  ROUTE.map((id) => {
    const record = AIRPORT_RECORDS[id]
    return Object.freeze({
      id,
      kind: "airport",
      lat: record.lat,
      lon: record.lon,
      // lookupAirport: meters to feet, rounded.
      elevationFt: Math.round(record.elev * 3.28084),
      magneticVariationDeg: 0,
    })
  }),
)

/**
 * The winds aloft: 320/20 everywhere. The leg's wind is named for the forecast
 * model's grid point nearest its midpoint.
 */
const WINDS_STATION = "44.50N 92.75W"
const WIND = Object.freeze({ dirDegTrue: 320, speedKt: 20 })

/**
 * computeNavlog's output for `navlogInput`, whatever the date (pinned by
 * demo.test.mjs against the template): two segments of the one leg, the
 * totals, the POH cruise row at 4500 ft and 2400 RPM interpolated between
 * the 4000 and 6000 ft rows (Figure 5-7), and the endurance in item 19.
 */
const NAVLOG = Object.freeze({
  tasKt: 109.75,
  gph: 7.0249999999999995,
  legs: Object.freeze([
    Object.freeze({
      segment: "climb",
      magneticHeading: 158,
      groundspeedKt: 80,
      distanceNm: 8,
      eteMin: 6,
      fuelGal: 2.3,
    }),
    Object.freeze({
      segment: "cruise",
      magneticHeading: 161,
      groundspeedKt: 129,
      distanceNm: 58,
      eteMin: 27,
      fuelGal: 3.2,
    }),
  ]),
  totals: Object.freeze({
    distanceNm: 66,
    eteMin: 33,
    fuelGal: 5.5,
    fuelRemainingGal: 44.5,
    reserveMin: 380,
    reserveOk: true,
  }),
})

/** The route's FPL items that do not depend on the date (lib/fpl.ts buildFlightPlan). */
const FLIGHT_PLAN_ITEMS = Object.freeze({
  item7: "N738ZU",
  item8: "VG",
  item9: "C172/L",
  item10: "SG/C",
  item15: "N0110VFR DCT",
  item16: "KRST0033",
  item19: "E/0707 P/1",
})

const PLAN_TODOS = Object.freeze([
  {
    content:
      "Read the aircraft baseline, recall the pilot's overrides, and parse the route, altitude and departure time",
    status: "completed",
  },
  {
    content: "Find the weather stations along the route and look up POH performance",
    status: "in_progress",
  },
  { content: "Compute the navlog and its forecast and save it to the workspace", status: "pending" },
  { content: "Brief the pilot and file only on request", status: "pending" },
])

const MEMORY = Object.freeze({
  data: Object.freeze({
    subject: "N738ZU",
    predicate: "has",
    value: "long-range tanks, 50 gal usable",
  }),
  content: "N738ZU has long-range tanks: 50 gal usable.",
})

const PERFORMANCE_BRIEF =
  "Cruise at 4500 ft, 2400 RPM, standard temperature: 64% BHP at 4000 ft and 60% at 6000 ft, about 110 KTAS and 7.0 GPH interpolated [poh/cruise-performance.md, Figure 5-7]."

const pad2 = (n) => String(n).padStart(2, "0")
/** `DDHHMM`, the day-hour-minute group METARs, TAFs and FB headers use. */
const ddhhmm = (ms) => {
  const d = new Date(ms)
  return `${pad2(d.getUTCDate())}${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}`
}
const hhmm = (ms) => ddhhmm(ms).slice(2)
const ddhh = (ms) => ddhhmm(ms).slice(0, 4)
const floorTo = (ms, step) => Math.floor(ms / step) * step
/** A duration in minutes as `h:mm`, the way the brief's KeyNumbers show ETE and reserve. */
const hMm = (min) => `${Math.floor(min / 60)}:${pad2(min % 60)}`

/** The next 1400Z at or after `now`, as lib/fpl.ts parseUtcInstant resolves "1400Z". */
function nextDeparture(now) {
  const day = new Date(now)
  const today = Date.UTC(
    day.getUTCFullYear(),
    day.getUTCMonth(),
    day.getUTCDate(),
    DEPARTURE_HOUR_UTC,
  )
  return today < now ? today + DAY_MS : today
}

/**
 * Throws when the live `resolveDeparture` would now resolve "1400Z" to a
 * different instant than the scenario scripted (1400Z has passed since the
 * scenario was built). The capture calls it right before sending the prompt.
 */
export function assertScenarioCurrent(scenario, now = Date.now()) {
  const departureUtc = new Date(nextDeparture(now)).toISOString()
  if (departureUtc !== scenario.departureUtc) {
    throw new Error(
      `The demo scenario is stale: "1400Z" now resolves to ${departureUtc}, but the scenario scripted ${scenario.departureUtc}. Rebuild it with demoScenario({ now }) and restart aimock and the AWC stub with the same now.`,
    )
  }
}

/** The winds forecast has a step every three hours, each used an hour and a half either side. */
const WINDS_STEP_MS = 3 * HOUR_MS

/**
 * The weather the AWC stub serves for a clock reading, in the shapes AWC sends
 * and the template's computeNavlog parses (see the template's forecast and
 * winds-aloft tests): both fields VFR, clear, 10 SM, wind 320 at 8; a TAF that
 * covers the next 30 hours, so it always reaches the 1400Z flight; winds aloft
 * 320/20 at every level; no AIRMET, SIGMET or G-AIRMET.
 */
export function demoAwcData(now) {
  // The routine observation at :53 past the hour, the latest one before now.
  let observed = floorTo(now, HOUR_MS) + 53 * 60_000
  if (observed > now) observed -= HOUR_MS
  // TAFs are issued 40 minutes before each six-hourly cycle and run 30 hours.
  const tafFrom = floorTo(now, 6 * HOUR_MS)
  const tafTo = tafFrom + 30 * HOUR_MS
  const tafIssued = tafFrom - 40 * 60_000
  const surface = { KSTP: { temp: 12, dewp: 3, altim: 1020, a: "A3012" } }
  surface.KRST = { temp: 11, dewp: 2, altim: 1020.3, a: "A3013" }
  surface.KOWA = { temp: 11, dewp: 2, altim: 1020.3, a: "A3013" }
  const metars = {}
  const tafs = {}
  for (const id of Object.keys(surface)) {
    const s = surface[id]
    metars[id] = {
      icaoId: id,
      // AWC stamps a routine report with the hour it is for.
      reportTime: new Date(observed + 7 * 60_000).toISOString(),
      obsTime: Math.floor(observed / 1000),
      temp: s.temp,
      dewp: s.dewp,
      wdir: 320,
      wspd: 8,
      visib: "10+",
      altim: s.altim,
      rawOb: `METAR ${id} ${ddhhmm(observed)}Z 32008KT 10SM CLR ${pad2(s.temp)}/${pad2(s.dewp)} ${s.a}`,
      clouds: [{ cover: "CLR" }],
      fltCat: "VFR",
    }
    tafs[id] = {
      icaoId: id,
      issueTime: new Date(tafIssued).toISOString(),
      validTimeFrom: Math.floor(tafFrom / 1000),
      validTimeTo: Math.floor(tafTo / 1000),
      rawTAF: `TAF ${id} ${ddhhmm(tafIssued)}Z ${ddhh(tafFrom)}/${ddhh(tafTo)} 32008KT P6SM SKC`,
      fcsts: [
        {
          timeFrom: Math.floor(tafFrom / 1000),
          timeTo: Math.floor(tafTo / 1000),
          fcstChange: null,
          wdir: 320,
          wspd: 8,
          visib: "6+",
          wxString: null,
          clouds: [{ cover: "SKC", base: null }],
        },
      ],
    }
  }
  return {
    airports: AIRPORT_RECORDS,
    metars,
    tafs,
    wind: WIND,
    gairmet: [],
    airsigmet: [],
  }
}

/** One aimock script for both turns and the performance subagent, plus everything the capture asserts. */
export function demoScenario({ now = Date.now() } = {}) {
  const departure = nextDeparture(now)
  const departureUtc = new Date(departure).toISOString()
  // resolveDeparture: hours ahead to one decimal.
  const hoursAhead = Math.round(((departure - now) / HOUR_MS) * 10) / 10
  const eta = departure + NAVLOG.totals.eteMin * 60_000
  // The step computeNavlog takes the leg's winds from: the nearest to its mid-time.
  const windsStep = Math.round((departure + eta) / 2 / WINDS_STEP_MS) * WINDS_STEP_MS
  const etaUtc = new Date(eta).toISOString()
  const day = new Date(departure)
  const departureLabel = `1400Z ${day.getUTCDate()} ${MONTHS[day.getUTCMonth()]} ${day.getUTCFullYear()}`
  const dof = `${String(day.getUTCFullYear()).slice(-2)}${pad2(day.getUTCMonth() + 1)}${pad2(day.getUTCDate())}`
  const awc = demoAwcData(now)

  const navlogInput = {
    aircraft: { ...AIRCRAFT },
    altitudeFt: ALTITUDE_FT,
    // The pilot's own words: resolveDeparture settled the instant they mean.
    departureTimeUtc: "1400Z",
    // Identifiers only. computeNavlog looks up the positions and elevations.
    waypoints: WAYPOINTS.map(({ id, kind }) => ({ id, kind })),
    // The route has no en-route reporting station: the demo skips
    // findRouteStations, and computeNavlog briefs the two airports.
    stations: [],
  }
  const flightPlan = {
    item7: FLIGHT_PLAN_ITEMS.item7,
    item8: FLIGHT_PLAN_ITEMS.item8,
    item9: FLIGHT_PLAN_ITEMS.item9,
    item10: FLIGHT_PLAN_ITEMS.item10,
    item13: `KSTP${hhmm(departure)}`,
    item15: FLIGHT_PLAN_ITEMS.item15,
    item16: FLIGHT_PLAN_ITEMS.item16,
    item18: `DOF/${dof}`,
    item19: FLIGHT_PLAN_ITEMS.item19,
  }
  // The id computeNavlog returns for this navlog: its route and a digest of its
  // altitude and FPL message (`lib/thread-navlogs.ts`), so a script can name it.
  const fplMessage = [
    `(FPL-${flightPlan.item7}-${flightPlan.item8}`,
    `-${flightPlan.item9}-${flightPlan.item10}`,
    `-${flightPlan.item13}`,
    `-${flightPlan.item15}`,
    `-${flightPlan.item16}`,
    `-${flightPlan.item18}`,
    `-${flightPlan.item19})`,
  ].join("\n")
  const navlogDigest = createHash("sha256").update(`${ALTITUDE_FT}\n${fplMessage}`).digest("hex")
  const navlogId = `${ROUTE.join("-")}-${navlogDigest.slice(0, 8)}`

  const performanceInput = `Performance for ${ROUTE.join(", ")} at ${ALTITUDE_FT} ft, cruise ${AIRCRAFT.cruiseRpm} RPM.`

  // What computeNavlog's forecast block says for this flight (the fields the
  // capture and the tests read): each airport VFR now and at its time from
  // the stub's METAR and TAF, the one leg's winds covered, no
  // advisory, nothing preliminary, and a GO floor with no reason.
  const forecast = {
    winds: [
      {
        leg: 1,
        station: WINDS_STATION,
        altitudeFt: ALTITUDE_FT,
        dirDegTrue: WIND.dirDegTrue,
        speedKt: WIND.speedKt,
        forUseFromUtc: new Date(windsStep - WINDS_STEP_MS / 2).toISOString(),
        forUseToUtc: new Date(windsStep + WINDS_STEP_MS / 2).toISOString(),
        covered: true,
      },
    ],
    airports: ROUTE.map((id, index) => ({
      id,
      role: index === 0 ? "origin" : "destination",
      categoryNow: "VFR",
      categoryAtTime: "VFR",
    })),
    advisories: [],
    coverage: { preliminary: false, reasons: [] },
    verdictFloor: { level: "GO", reasons: [] },
  }

  const t = NAVLOG.totals
  const reserve = hMm(t.reserveMin)
  const cruiseFigure = `${AIRCRAFT.cruiseRpm} RPM, ${NAVLOG.gph.toFixed(1)} GPH`
  const observed = `${hhmm(awc.metars.KRST.obsTime * 1000)}Z`
  // The route's planning answer, as the model returns it under the brief
  // kit's response schema (web/app/brief/schema.ts): BottomLine, RouteSummary,
  // WatchFor, KeyNumbers, Assumptions, Citations, then one closing Prose. The
  // citation ids run in the order they are first cited, as the route asks.
  const planClosing =
    "Want me to file the plan, try another altitude, or re-brief closer to departure?"
  const planAnswer = JSON.stringify({
    ui: [
      {
        BottomLine: {
          props: {
            level: "GO",
            reason: `KSTP and KRST are VFR now and at the ${hhmm(eta)}Z ETA, with no advisory during the flight.`,
            cite: ["c1", "c2", "c3", "c4"],
          },
        },
      },
      {
        RouteSummary: {
          props: {
            from: "KSTP",
            to: "KRST",
            via: [],
            altitudeFt: ALTITUDE_FT,
            departureUtc: `${departureUtc.slice(0, 10)} ${hhmm(departure)}Z`,
          },
        },
      },
      { WatchFor: { props: { items: [] } } },
      {
        KeyNumbers: {
          props: {
            items: [
              { label: "Distance", value: String(t.distanceNm), unit: "nm", cite: [] },
              {
                label: "ETE (takeoff to landing)",
                value: hMm(t.eteMin),
                unit: null,
                cite: [],
              },
              {
                label: "Fuel burned (includes 1.1 gal for start, taxi and takeoff)",
                value: t.fuelGal.toFixed(1),
                unit: "gal",
                cite: ["c5"],
              },
              {
                label: "Fuel at landing",
                value: t.fuelRemainingGal.toFixed(1),
                unit: "gal",
                cite: [],
              },
              { label: `Reserve at ${cruiseFigure}`, value: reserve, unit: null, cite: ["c5"] },
            ],
          },
        },
      },
      {
        Assumptions: {
          props: {
            items: [
              { statement: `Departure ${departureLabel}`, origin: "pilot" },
              {
                statement: `${AIRCRAFT.usableFuelGal} gal usable for long-range tanks, from the aircraft baseline`,
                origin: "default",
              },
              {
                statement: `Cruise ${AIRCRAFT.cruiseRpm} RPM, from the aircraft baseline`,
                origin: "default",
              },
              { statement: "1 person on board assumed — tell me if different", origin: "default" },
            ],
          },
        },
      },
      {
        Citations: {
          props: {
            items: [
              { id: "c1", source: "METAR KSTP", locator: observed },
              { id: "c2", source: "METAR KRST", locator: observed },
              { id: "c3", source: "TAF KSTP", locator: "" },
              { id: "c4", source: "TAF KRST", locator: "" },
              { id: "c5", source: "poh/cruise-performance.md", locator: "Figure 5-7" },
            ],
          },
        },
      },
      { Prose: { props: { markdown: planClosing } } },
    ],
  })

  // The filing confirmation: any reply that is not a planning brief is a
  // single Prose, so the chat shows its markdown and nothing else.
  const filedText = [
    `Recorded the flight plan for N738ZU KSTP→KRST, departing ${departureLabel}. This demo records it in the workspace; it does not transmit to Flight Service.`,
    `Item 15, ${flightPlan.item15}, is 110 kt true airspeed, VFR, direct; item 16, ${flightPlan.item16}, is KRST in 33 min.`,
  ].join("\n")
  const filedAnswer = JSON.stringify({ ui: [{ Prose: { props: { markdown: filedText } } }] })

  const todos = PLAN_TODOS.map((todo) => ({ ...todo }))
  const memory = { data: { ...MEMORY.data }, content: MEMORY.content }

  const fixtures = script()
    // The parent, turn 1, in the route's order.
    .user(DEMO_PROMPT)
    .callsTool("readDoc", { path: BASELINE_PATH })
    .callsTool("recall", { query: PROFILE_QUERY })
    .callsTool("resolveDeparture", { departure: "1400Z" })
    .callsTool("writeTodos", { todos })
    .callsTool("lookupAirport", { id: "KSTP" })
    .callsTool("lookupAirport", { id: "KRST" })
    .callsTool("task", { subagent: "performance", input: performanceInput })
    .callsTool("computeNavlog", navlogInput)
    .callsTool("remember", memory)
    .replies(planAnswer)
    // The parent, turn 2: the runtime asks the pilot to approve this call.
    .user(DEMO_FILE_PROMPT)
    .callsTool("fileFlightPlan", { navlogId })
    .replies(filedAnswer)
    // The performance subagent, in its own thread.
    .user(performanceInput)
    .callsTool("readDoc", { path: "poh/cruise-performance.md" })
    .replies(PERFORMANCE_BRIEF)
    .build()

  return {
    now,
    prompt: DEMO_PROMPT,
    filePrompt: DEMO_FILE_PROMPT,
    departureUtc,
    departureLabel,
    hoursAhead,
    etaUtc,
    navlogInput,
    forecast,
    navlog: {
      tasKt: NAVLOG.tasKt,
      gph: NAVLOG.gph,
      legs: NAVLOG.legs.map((leg) => ({ ...leg })),
      totals: { ...NAVLOG.totals },
    },
    // The route as computeNavlog looks it up: what the core flies.
    waypoints: WAYPOINTS.map((waypoint) => ({ ...waypoint })),
    navlogId,
    flightPlan,
    todos,
    memory,
    performanceInput,
    performanceBrief: PERFORMANCE_BRIEF,
    planAnswer,
    filedAnswer,
    // The text of each answer the chat renders verbatim, which the capture
    // waits for: the planning brief's closing Prose and the filing Prose.
    planAnswerText: planClosing,
    filedAnswerText: filedText,
    planTools: [
      "readDoc",
      "recall",
      "resolveDeparture",
      "writeTodos",
      "lookupAirport",
      "lookupAirport",
      "task",
      "computeNavlog",
      "remember",
    ],
    fileTools: ["fileFlightPlan"],
    fixtures,
  }
}

/**
 * The scenario for the clock at import. A capture that runs near 1400Z should
 * build its own with `demoScenario({ now })` right before starting aimock and
 * the AWC stub with the same `now`.
 */
export const DEMO_SCENARIO = demoScenario()
export const DEMO_FIXTURES = DEMO_SCENARIO.fixtures
export const DEMO_NAVLOG_INPUT = DEMO_SCENARIO.navlogInput
/** The parent's turn-1 tool steps, in order, and its planning answer. */
export const DEMO_PLAN_TOOLS = DEMO_SCENARIO.planTools
export const DEMO_PLAN_ANSWER = DEMO_SCENARIO.planAnswer
