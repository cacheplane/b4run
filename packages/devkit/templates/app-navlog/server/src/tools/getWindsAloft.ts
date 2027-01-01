import type { B4ToolContext, ToolDisplay } from "@b4run/sdk"
import { cruiseWind, fetchWinds, windsWindow } from "../lib/forecast/winds.js"
import { findWaypoint, type WaypointRef } from "../lib/waypoints.js"
import type { WindAtLevel } from "../lib/winds-aloft.js"

const UTC_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]00:?00)$/

export interface WindsAloft {
  readonly waypoint: string
  /** The forecast model's grid point nearest the waypoint, e.g. "44.50N 92.75W". */
  readonly station: string
  /** The altitude the wind is for: the one asked about, or the nearest forecast level. */
  readonly altitudeFt: number
  /** The time asked about. */
  readonly validAtUtc: string
  /** False when the forecast does not reach validAtUtc, and the brief is preliminary. */
  readonly covered: boolean
  /** When the model run started, and how many hours later the forecast is for. */
  readonly basedOnUtc: string
  readonly forecastHours: number
  readonly forUseFromUtc: string
  readonly forUseToUtc: string
  /** Present when the wind is for another time or level: why, in a sentence the brief can use. */
  readonly note?: string
  readonly wind: WindAtLevel
}

interface WindsAloftInput {
  /** An airport or navaid, by identifier. */
  readonly waypoint: WaypointRef
  readonly altitudeFt: number
  readonly validAtUtc: string
}

/**
 * Forecast wind and temperature at an altitude over an airport or navaid, from
 * NOAA's GFS model. For a time or altitude the pilot asks about: computeNavlog
 * already takes the forecast for every leg of a plan. validAtUtc is that time
 * as an ISO 8601 UTC instant; the tool picks the forecast for it, so never work
 * out forecast hours yourself. covered false means the forecast does not reach
 * that time yet, so the winds are preliminary.
 */
export default async (input: WindsAloftInput, ctx: B4ToolContext): Promise<WindsAloft> => {
  const validAtUtc = input.validAtUtc?.trim() ?? ""
  const at = Date.parse(validAtUtc)
  if (!UTC_INSTANT.test(validAtUtc) || Number.isNaN(at)) {
    throw new Error(
      `validAtUtc must be an ISO 8601 UTC instant such as 2026-10-06T14:00:00Z, got "${input.validAtUtc}"`,
    )
  }
  const now = Date.now()
  const waypoint = await findWaypoint(input.waypoint, ctx.signal)
  const { grid, forecastHours, use } = await fetchWinds([waypoint], at, now, ctx.signal)
  const { station, levelFt, wind, fallback } = cruiseWind(grid, waypoint, input.altitudeFt)
  const { fromMs, toMs } = windsWindow(now)
  const covered = fromMs <= at && at <= toMs
  const notes = [
    ...(covered
      ? []
      : at > toMs
        ? [
            `The winds forecast is used up to ${new Date(toMs).toISOString()} and does not reach ${validAtUtc} yet. These winds are preliminary.`,
          ]
        : [
            `${validAtUtc} is before the newest forecast starts, at ${new Date(fromMs).toISOString()}.`,
          ]),
    ...(fallback === null
      ? []
      : [`Winds ${fallback} ${levelFt.toLocaleString("en-US")} ft are not forecast there.`]),
  ]
  return {
    waypoint: waypoint.id,
    station,
    altitudeFt: levelFt,
    validAtUtc,
    covered,
    basedOnUtc: new Date(grid.runMs).toISOString(),
    forecastHours,
    forUseFromUtc: new Date(use.fromMs).toISOString(),
    forUseToUtc: new Date(use.toMs).toISOString(),
    ...(notes.length > 0 ? { note: notes.join(" ") } : {}),
    wind,
  }
}

export const display = {
  icon: "web",
  running: ({ waypoint, altitudeFt }) =>
    `Fetching winds aloft at ${waypoint.id.toUpperCase()} for ${altitudeFt} ft`,
  done: (_input, out) =>
    `Winds at ${out.waypoint} ${out.altitudeFt} ft: ${out.wind.dirDegTrue}° at ${out.wind.speedKt} kt${out.covered ? "" : " (preliminary)"}`,
  failed: ({ waypoint, altitudeFt }) =>
    `Couldn't fetch winds aloft at ${waypoint.id.toUpperCase()} for ${altitudeFt} ft`,
} satisfies ToolDisplay<WindsAloftInput, WindsAloft>
