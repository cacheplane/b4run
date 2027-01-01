import { distanceNm, type LatLon } from "../geo.js"
import { GfsNotPublished, gfs } from "../gfs.js"
import {
  type GridPoint,
  interpolateWind,
  PRESSURE_LEVELS_MB,
  type WindAtLevel,
  type WindLevel,
  type WindsGrid,
  windAt,
} from "../winds-aloft.js"
import type { TimeWindow } from "./types.js"

const HOUR_MS = 3_600_000
/** GFS runs at 0000Z, 0600Z, 1200Z and 1800Z, */
const RUN_EVERY_MS = 6 * HOUR_MS
/** and a run's hours are on the server about this long after it starts. */
const PUBLISHED_AFTER_MS = 5 * HOUR_MS
/**
 * Every third hour, so that an ordinary flight needs one or two requests. Each
 * one is used for the hour and a half either side of it.
 */
const STEP_MS = 3 * HOUR_MS
/**
 * How much of a run is used. The model goes on for days, but a flight beyond
 * this is called preliminary, as its TAFs are. The newest run is at most 11
 * hours old, so this always reaches a flight in the next 24 hours.
 */
const REACH_MS = 36 * HOUR_MS
/** How many runs to try, newest first, while the newest is still being published. */
const RUNS_TO_TRY = 3

const newestRun = (now: number): number =>
  Math.floor((now - PUBLISHED_AFTER_MS) / RUN_EVERY_MS) * RUN_EVERY_MS

/** The times the winds forecast is used for. */
export function windsWindow(now: number): TimeWindow {
  const fromMs = newestRun(now)
  return { fromMs, toMs: fromMs + REACH_MS }
}

/** The instant of the forecast used at `at`: the nearest step, and no further than the window. */
function stepFor(at: number, now: number): number {
  const { fromMs, toMs } = windsWindow(now)
  return Math.min(toMs, Math.max(fromMs, Math.round(at / STEP_MS) * STEP_MS))
}

/** One step of the forecast, over the box it was asked for. */
export interface WindsForecast {
  readonly grid: WindsGrid
  /** Hours from the start of the model run to the step. */
  readonly forecastHours: number
  readonly use: TimeWindow
}

const pad = (n: number, width: number): string => String(n).padStart(width, "0")

/**
 * The western and eastern edge of the narrower band that holds the longitudes:
 * counted from 0 to 360, or from -180 to 180 for a route across Greenwich.
 */
function westToEast(lons: readonly number[]): readonly [number, number] {
  const band = (values: readonly number[]) => [Math.min(...values), Math.max(...values)] as const
  const world = band(lons.map((lon) => (lon + 360) % 360))
  const greenwich = band(lons.map((lon) => ((lon + 540) % 360) - 180))
  return greenwich[1] - greenwich[0] < world[1] - world[0] ? greenwich : world
}

/** The GRIB filter's path for a run, a forecast hour and the whole-degree box around the points. */
export function windsPath(runMs: number, hour: number, points: readonly LatLon[]): string {
  const run = new Date(runMs)
  const day = `${run.getUTCFullYear()}${pad(run.getUTCMonth() + 1, 2)}${pad(run.getUTCDate(), 2)}`
  const cycle = pad(run.getUTCHours(), 2)
  const lats = points.map(({ lat }) => lat)
  const [west, east] = westToEast(points.map(({ lon }) => lon))
  const query = new URLSearchParams({
    dir: `/gfs.${day}/${cycle}/atmos`,
    file: `gfs.t${cycle}z.pgrb2.0p25.f${pad(hour, 3)}`,
  })
  for (const field of ["UGRD", "VGRD", "TMP", "HGT"]) query.set(`var_${field}`, "on")
  for (const mb of PRESSURE_LEVELS_MB) query.set(`lev_${mb}_mb`, "on")
  query.set("lev_surface", "on")
  query.set("subregion", "")
  query.set("toplat", String(Math.ceil(Math.max(...lats))))
  query.set("bottomlat", String(Math.floor(Math.min(...lats))))
  query.set("leftlon", String(Math.floor(west)))
  query.set("rightlon", String(Math.ceil(east)))
  return `/cgi-bin/filter_gfs_0p25_1hr.pl?${query.toString()}`
}

/**
 * The forecast for the time `at` over the box around `points`. Throws when none
 * can be had: a navlog needs winds, and nothing here ever stands in for them.
 */
export async function fetchWinds(
  points: readonly LatLon[],
  at: number,
  now: number,
  signal?: AbortSignal,
): Promise<WindsForecast> {
  const validMs = stepFor(at, now)
  try {
    for (let i = 0; i < RUNS_TO_TRY; i++) {
      const runMs = newestRun(now) - i * RUN_EVERY_MS
      const forecastHours = (validMs - runMs) / HOUR_MS
      const grid = await gfs
        .get(windsPath(runMs, forecastHours, points), { runMs, validMs }, signal)
        .catch((error: unknown) => {
          if (error instanceof GfsNotPublished) return null
          throw error
        })
      if (grid === null) continue
      const use = { fromMs: validMs - STEP_MS / 2, toMs: validMs + STEP_MS / 2 }
      return { grid, forecastHours, use }
    }
    throw new Error(`none of the last ${RUNS_TO_TRY} model runs is published for that time`)
  } catch (error) {
    // A cancelled run is not a winds failure.
    signal?.throwIfAborted()
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(
      `no winds-aloft forecast is available (NOAA GFS: ${reason}). Without winds there is no heading, time or fuel, and calm air was not assumed; try again in a few minutes`,
    )
  }
}

/** The wind for a cruise over a point, and the level it is for. */
export interface CruiseWind {
  /** The grid point, e.g. "44.50N 92.75W". */
  readonly station: string
  /** The cruise altitude, or the nearest forecast level when the cruise is outside them. */
  readonly levelFt: number
  readonly wind: WindAtLevel
  /** Where the cruise is, when it is outside the forecast's levels. */
  readonly fallback: "below" | "above" | null
}

const gridPointName = ({ lat, lon }: LatLon): string =>
  `${Math.abs(lat).toFixed(2)}${lat < 0 ? "S" : "N"} ${Math.abs(lon).toFixed(2)}${lon < 0 ? "W" : "E"}`

/**
 * The wind at `altitudeFt` over the grid point nearest to `point`: at most 11 nm
 * away, since they are a quarter of a degree apart. A cruise below the lowest
 * level above the model's ground takes that level's wind.
 */
export function cruiseWind(grid: WindsGrid, point: LatLon, altitudeFt: number): CruiseWind {
  const nearest = grid.points.reduce<{ point: GridPoint; nm: number } | null>((best, candidate) => {
    const nm = distanceNm(point, candidate)
    return best === null || nm < best.nm ? { point: candidate, nm } : best
  }, null)?.point
  const lowest = nearest?.levels[0]
  const highest = nearest?.levels.at(-1)
  if (nearest === undefined || lowest === undefined || highest === undefined) {
    throw new Error("no winds-aloft forecast is available: the grid has no levels over the route")
  }
  const station = gridPointName(nearest)
  const wind = interpolateWind(nearest.levels, altitudeFt)
  if (wind !== null) return { station, levelFt: altitudeFt, wind, fallback: null }
  const at = (level: WindLevel, fallback: "below" | "above"): CruiseWind => ({
    station,
    levelFt: Math.round(level.altitudeFt),
    wind: windAt(level),
    fallback,
  })
  return altitudeFt < lowest.altitudeFt ? at(lowest, "below") : at(highest, "above")
}

const feet = (n: number): string => `${n.toLocaleString("en-US")} ft`

/** Why a wind is for another level than the cruise, e.g. "Winds below 1,848 ft are not forecast". */
export function otherLevel({ fallback, levelFt }: CruiseWind): string | null {
  if (fallback === null) return null
  // Under the lowest level is the ground; over the highest the model goes on, unasked.
  return `Winds ${fallback} ${feet(levelFt)} are not ${fallback === "below" ? "forecast" : "requested"}`
}

/** The forecast note for a leg flown on another level's wind; null when it used the cruise's. */
export function cruiseWindNote(leg: number, choice: CruiseWind): string | null {
  const why = otherLevel(choice)
  if (why === null) return null
  return `${why} at ${choice.station}; leg ${leg} uses the ${feet(choice.levelFt)} wind there`
}
