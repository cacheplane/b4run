import type { B4ToolContext, ToolDisplay } from "@b4run/sdk"
import { BASELINE_AIRCRAFT, MAX_USABLE_FUEL_GAL, SEATS } from "../lib/aircraft.js"
import { fetchAdvisoriesNear } from "../lib/forecast/advisories.js"
import { buildForecast, legIntervals } from "../lib/forecast/build.js"
import { hhmmZ, intervalCovered } from "../lib/forecast/coverage.js"
import { fetchMetars } from "../lib/forecast/metar.js"
import { fetchTafs } from "../lib/forecast/taf.js"
import type { Forecast, LegWind } from "../lib/forecast/types.js"
import { cruiseWind, cruiseWindNote, fetchWinds, windsWindow } from "../lib/forecast/winds.js"
import { assertFlightPlan, MAX_POINTS_BETWEEN } from "../lib/fpl.js"
import {
  type Navlog,
  type NavlogInput,
  type NavlogWaypoint,
  computeNavlog as navlogOf,
} from "../lib/navlog.js"
import { navlogReport, reportPath } from "../lib/report.js"
import {
  ADVISORY_SAMPLE_NM,
  MAX_CORRIDOR_NM,
  placeOnRoute,
  routeSamplePoints,
} from "../lib/route-corridor.js"
import { departureInThread, navlogIdOf, rememberNavlog } from "../lib/thread-navlogs.js"
import { findWaypoint, type WaypointRef } from "../lib/waypoints.js"

/**
 * What the pilot chose, and identifiers. There is no field for a coordinate, an
 * elevation, a distance or a wind: the tool looks those up and computes them.
 */
export interface ComputeNavlogInput {
  /** The route in order, origin first: airports and navaids, by identifier. */
  readonly waypoints: readonly WaypointRef[]
  readonly altitudeFt: number
  /** The departure in the pilot's words, as given to resolveDeparture: 1400Z, or tomorrow 1400Z. */
  readonly departureTimeUtc: string
  /** Only what the pilot said, now or in a recalled fact. The demo aircraft fills in the rest. */
  readonly aircraft?: {
    readonly tailNumber?: string
    readonly cruiseRpm?: number
    readonly usableFuelGal?: number
  }
  /** The identifiers of the en-route stations findRouteStations returned. */
  readonly stations?: readonly string[]
  /** Default 1. */
  readonly personsOnBoard?: number
}

export type ComputeNavlogOutput = Navlog & {
  /** Names this navlog to fileFlightPlan and renderChart, in this conversation. */
  readonly navlogId: string
  readonly forecast: Forecast
}

interface LegWinds {
  readonly winds: readonly LegWind[]
  /** Legs flown on another level's wind, e.g. a cruise below the lowest one. */
  readonly levelNotes: readonly string[]
}

/** How many times to fly the route on its winds before settling for the last. */
const TIMING_ROUNDS = 3

const sameForecasts = (a: LegWinds, b: LegWinds): boolean =>
  a.winds.every((wind, i) => wind.forUseFromUtc === b.winds[i]?.forUseFromUtc)

const midpoint = (a: NavlogWaypoint, b: NavlogWaypoint) => ({
  lat: (a.lat + b.lat) / 2,
  lon: (a.lon + b.lon) / 2,
})

/** Refuse what no 172N can do, or what the approval card could not show, before any request. */
function assertChoices({ waypoints, aircraft, personsOnBoard }: ComputeNavlogInput): void {
  const between = waypoints.length - 2
  if (between > MAX_POINTS_BETWEEN) {
    throw new Error(
      `a route takes up to ${MAX_POINTS_BETWEEN} points between its ends, so that the pilot can read all of it before filing, and this one has ${between}; leave some out, or plan it as two flights`,
    )
  }
  const fuel = aircraft?.usableFuelGal
  if (fuel !== undefined && !(fuel > 0 && fuel <= MAX_USABLE_FUEL_GAL)) {
    throw new Error(
      `usable fuel must be more than 0 and at most ${MAX_USABLE_FUEL_GAL} gal, the most a 172N carries (poh/weights-and-fuel.md), got ${fuel}`,
    )
  }
  if (
    personsOnBoard !== undefined &&
    !(Number.isInteger(personsOnBoard) && personsOnBoard >= 1 && personsOnBoard <= SEATS)
  ) {
    throw new Error(
      `people on board must be a whole number from 1 to ${SEATS}, got ${personsOnBoard}`,
    )
  }
}

/** Why the form would not take this navlog's flight plan, as a note; none when it would. */
function filingNotes(navlog: Navlog): string[] {
  try {
    assertFlightPlan(navlog.flightPlan)
    return []
  } catch (error) {
    return [
      `This flight can be planned but cannot be filed: ${error instanceof Error ? error.message : String(error)}.`,
    ]
  }
}

/**
 * Compute the navlog and its weather in code. Pass the route's identifiers, the
 * cruise altitude, the departure and the identifiers of the en-route stations
 * from findRouteStations. The tool looks up every position, elevation and
 * variation, times every leg, takes the winds aloft forecast for the time each
 * leg is flown, saves the navlog to reports/, and returns the legs with a
 * forecast block: categories, advisories, whether the forecasts reach the
 * flight (coverage) and the verdict floor. It fails when no winds forecast is
 * available, and never assumes calm air. The forecast block is authoritative;
 * narrate it, never recompute it. The navlogId is how later tools refer to
 * this navlog.
 */
export default async (
  input: ComputeNavlogInput,
  ctx: B4ToolContext,
): Promise<ComputeNavlogOutput> => {
  assertChoices(input)
  const now = Date.now()
  const clock = () => now
  const waypoints = await Promise.all(input.waypoints.map((ref) => findWaypoint(ref, ctx.signal)))
  const base: NavlogInput = {
    aircraft: { ...BASELINE_AIRCRAFT, ...input.aircraft },
    altitudeFt: input.altitudeFt,
    // Resolve a clock-time departure once, so every pass times the same flight.
    departureTimeUtc: departureInThread(ctx.threadId, input.departureTimeUtc, clock),
    waypoints,
    winds: waypoints.slice(1).map(() => ({ dirDegTrue: 0, speedKt: 0 })),
    ...(input.personsOnBoard !== undefined ? { personsOnBoard: input.personsOnBoard } : {}),
  }
  const windows = [windsWindow(now)]

  // Each leg's wind, from the forecast for the middle of the time it is flown.
  const windsFor = async (navlog: Navlog): Promise<LegWinds> => {
    const winds: LegWind[] = []
    const levelNotes: string[] = []
    for (const { leg, startMs, endMs, midMs } of legIntervals(navlog)) {
      const from = waypoints[leg - 1] as NavlogWaypoint
      const to = waypoints[leg] as NavlogWaypoint
      const { grid, use } = await fetchWinds(waypoints, midMs, now, ctx.signal)
      const at = cruiseWind(grid, midpoint(from, to), input.altitudeFt)
      const levelNote = cruiseWindNote(leg, at)
      if (levelNote !== null) levelNotes.push(levelNote)
      winds.push({
        leg,
        station: at.station,
        // The level the wind is for: the cruise, or the nearest forecast level.
        altitudeFt: at.levelFt,
        ...at.wind,
        forUseFromUtc: new Date(use.fromMs).toISOString(),
        forUseToUtc: new Date(use.toMs).toISOString(),
        covered: intervalCovered(startMs, endMs, windows),
      })
    }
    return { winds, levelNotes }
  }

  // Time the flight in calm air to find which forecast each leg needs, then
  // again on those winds. That moves the times, so a leg can need the forecast
  // before or after; a few rounds settle it, and a flight that will not is noted.
  let flying = await windsFor(navlogOf(base, clock))
  let navlog = navlogOf({ ...base, winds: flying.winds }, clock)
  let next = await windsFor(navlog)
  for (let round = 1; round < TIMING_ROUNDS && !sameForecasts(flying, next); round++) {
    flying = next
    navlog = navlogOf({ ...base, winds: flying.winds }, clock)
    next = await windsFor(navlog)
  }
  const flown = legIntervals(navlog)
  // Coverage is of the intervals the returned navlog flies.
  const winds = flying.winds.map((w, i) => ({ ...w, covered: next.winds[i]?.covered ?? false }))
  const unsettled = winds.flatMap((w, i) => {
    const other = next.winds[i]
    const interval = flown[i]
    if (!other || !interval || other.forUseFromUtc === w.forUseFromUtc) return []
    const span = (wind: LegWind) =>
      `${hhmmZ(Date.parse(wind.forUseFromUtc))}–${hhmmZ(Date.parse(wind.forUseToUtc))}`
    return [
      `Winds for leg ${w.leg} are from the forecast for use ${span(w)}, but flown on those winds the leg's mid-time, ${hhmmZ(interval.midMs)}, falls in the one for use ${span(other)}.`,
    ]
  })

  const notes = [...flying.levelNotes, ...unsettled]

  // En route: each intermediate airport waypoint, at the end of the leg
  // arriving there, then the corridor stations it does not repeat.
  const origin = waypoints[0]
  const destination = waypoints.at(-1)
  const endIds = new Set([origin?.id, destination?.id])
  const vias = waypoints.slice(1, -1).flatMap((w, i) => {
    const arriving = flown[i]
    if (w.kind !== "airport" || !arriving || endIds.has(w.id)) return []
    return [{ id: w.id, alongNm: arriving.endNm, atMs: arriving.endMs }]
  })
  const routeIds = new Set([...endIds, ...vias.map((via) => via.id)])
  const stationIds = [
    ...new Set((input.stations ?? []).map((id) => id.trim().toUpperCase())),
  ].filter((id) => !routeIds.has(id))
  const ends = [origin, destination]
    .filter((w): w is NavlogWaypoint => w?.kind === "airport")
    .map((w) => w.id)
  const ids = [...new Set([...ends, ...vias.map((via) => via.id), ...stationIds])]
  const [metars, tafs, advisories] = await Promise.all([
    fetchMetars(ids, ctx.signal),
    fetchTafs(ids, ctx.signal),
    // Along each leg too, so an advisory across the middle of a long leg is found.
    fetchAdvisoriesNear(routeSamplePoints(waypoints, ADVISORY_SAMPLE_NM), ctx.signal),
  ])
  const corridor = stationIds.flatMap((id) => {
    const { lat, lon } = metars.find((metar) => metar.id === id) ?? {}
    // A station can stop reporting between findRouteStations and here.
    if (lat == null || lon == null) {
      notes.push(`${id} has no METAR now, so it is left out of the route's weather.`)
      return []
    }
    const { alongNm, offsetNm } = placeOnRoute({ lat, lon }, waypoints)
    if (offsetNm > MAX_CORRIDOR_NM) {
      throw new Error(`${id} is ${Math.round(offsetNm)} nm off the course, not en route`)
    }
    return [{ id, alongNm: Math.round(alongNm) }]
  })
  const stations = [...vias, ...corridor]
  notes.push(...filingNotes(navlog))
  try {
    await ctx.fs.writeFile(reportPath(navlog), navlogReport(navlog))
  } catch (error) {
    // The table is a copy; a read-only workspace must not cost the pilot the navlog.
    if (ctx.signal?.aborted) throw error
    notes.push("The navlog table could not be saved to the workspace.")
  }
  const forecast = buildForecast({
    navlog,
    winds,
    windWindows: windows,
    metars,
    tafs,
    advisories,
    stations,
    ...(notes.length > 0 ? { notes } : {}),
  })
  rememberNavlog(ctx.threadId, { navlog, floor: forecast.verdictFloor, computedAtMs: now })
  return { navlogId: navlogIdOf(navlog), ...navlog, forecast }
}

export const display = {
  icon: "tool",
  running: ({ waypoints }) =>
    `Computing the navlog and forecast for ${waypoints.length - 1} leg${waypoints.length === 2 ? "" : "s"}`,
  done: (_input, log) =>
    `Computed the navlog and forecast: ${log.totals.distanceNm} nm, ${log.totals.eteMin} min, ${log.totals.fuelGal} gal, reserve ${Math.round(log.totals.reserveMin)} min, ${log.forecast.verdictFloor.level} floor`,
  failed: ({ waypoints }) =>
    `Couldn't compute the navlog for ${waypoints.map((wp) => wp.id).join("–")}`,
  sources: (log) => log.sources.map((source) => ({ title: `${source.figure} (${source.path})` })),
} satisfies ToolDisplay<ComputeNavlogInput, ComputeNavlogOutput>
