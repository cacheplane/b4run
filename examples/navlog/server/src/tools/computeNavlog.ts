import type { B4ToolContext, ToolDisplay } from "@b4run/sdk"
import { BASELINE_AIRCRAFT, MAX_USABLE_FUEL_GAL, SEATS } from "../lib/aircraft.js"
import { fetchAdvisoriesNear } from "../lib/forecast/advisories.js"
import { buildForecast, legIntervals } from "../lib/forecast/build.js"
import { hhmmZ, intervalCovered } from "../lib/forecast/coverage.js"
import { fetchMetars } from "../lib/forecast/metar.js"
import { fetchTafs } from "../lib/forecast/taf.js"
import type { Forecast, LegWind } from "../lib/forecast/types.js"
import {
  chooseProduct,
  cruiseWind,
  cruiseWindNote,
  FORECAST_HOURS,
  fetchWindsProducts,
  windWindows,
} from "../lib/forecast/winds.js"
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
import { forUseWindow } from "../lib/winds-aloft.js"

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
 * flight (coverage) and the verdict floor. The forecast block is authoritative;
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
  const products = await fetchWindsProducts("all", ctx.signal)
  const windows = windWindows(products, now)

  // Each leg flown on another level's wind (a cruise below 3,000 ft), from
  // the last pick; the returned winds are always the last pick.
  const levelNotes = new Map<number, string>()
  const windsFor = (navlog: Navlog): LegWind[] =>
    legIntervals(navlog).map(({ leg, startMs, endMs, midMs }) => {
      const from = waypoints[leg - 1] as NavlogWaypoint
      const to = waypoints[leg] as NavlogWaypoint
      const choice = chooseProduct(products, midMs, now)
      const product = choice ? products.get(choice.forecastHours) : undefined
      const at = product ? cruiseWind(product, midpoint(from, to), input.altitudeFt) : null
      if (!choice || !at) {
        throw new Error(
          `no winds-aloft station in the published products for leg ${leg} (${from.id}–${to.id})`,
        )
      }
      const { wind } = at
      const levelNote = cruiseWindNote(leg, input.altitudeFt, at)
      if (levelNote === null) levelNotes.delete(leg)
      else levelNotes.set(leg, levelNote)
      return {
        leg,
        station: at.station,
        // The level the wind is for: the cruise, or the nearest forecast level.
        altitudeFt: at.levelFt,
        dirDegTrue: wind.dirDegTrue,
        speedKt: wind.speedKt,
        // Interpolated between levels; a whole degree is the forecast's precision.
        tempC: wind.tempC === null ? null : Math.round(wind.tempC),
        forUseFromUtc: choice.window.fromUtc,
        forUseToUtc: choice.window.toUtc,
        covered: intervalCovered(startMs, endMs, windows),
      }
    })

  // Pass 1: calm air, for each leg's time. Pass 2: the forecast for those times.
  const first = windsFor(navlogOf(base, clock))
  let navlog = navlogOf({ ...base, winds: first }, clock)
  // The winds changed the times. Re-pick each leg's product at its new mid-time;
  // when a leg moved to another product, time the flight once more on those winds.
  let winds = windsFor(navlog)
  if (winds.some((w, i) => w.forUseFromUtc !== first[i]?.forUseFromUtc)) {
    navlog = navlogOf({ ...base, winds }, clock)
  }
  // Coverage is of the intervals the returned navlog flies.
  const flown = legIntervals(navlog)
  winds = winds.map((w, i) => {
    const interval = flown[i]
    return interval
      ? { ...w, covered: intervalCovered(interval.startMs, interval.endMs, windows) }
      : w
  })
  // One re-pick only. If a leg's final mid-time still falls under another
  // forecast than the one its winds came from, keep these winds and say so.
  const unsettled = winds.flatMap((w, i) => {
    const interval = flown[i]
    const final = interval ? chooseProduct(products, interval.midMs, now) : null
    if (!interval || !final || final.window.fromUtc === w.forUseFromUtc) return []
    const used = FORECAST_HOURS.find((h) => {
      const product = products.get(h)
      return product !== undefined && forUseWindow(product, now)?.fromUtc === w.forUseFromUtc
    })
    const span = (from: string, to: string) => `${hhmmZ(Date.parse(from))}–${hhmmZ(Date.parse(to))}`
    const where = final.covered
      ? `falls in the ${final.forecastHours}-hour forecast (for use ${span(final.window.fromUtc, final.window.toUtc)})`
      : "falls outside every published forecast's window"
    return [
      `Winds for leg ${w.leg} are from ${used === undefined ? "the forecast" : `the ${used}-hour forecast`} (for use ${span(w.forUseFromUtc, w.forUseToUtc)}), but flown on those winds the leg's mid-time, ${hhmmZ(interval.midMs)}, ${where}; one re-timing did not settle it.`,
    ]
  })

  const notes = [...winds.flatMap((w) => levelNotes.get(w.leg) ?? []), ...unsettled]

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
