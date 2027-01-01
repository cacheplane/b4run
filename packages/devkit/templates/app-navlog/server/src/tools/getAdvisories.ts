import type { B4ToolContext, ToolDisplay } from "@b4run/sdk"
import { type Advisory, fetchAdvisoriesNear } from "../lib/forecast/advisories.js"
import { ADVISORY_SAMPLE_NM, routeSamplePoints } from "../lib/route-corridor.js"
import { findWaypoint, type WaypointRef } from "../lib/waypoints.js"

export type { Advisory } from "../lib/forecast/advisories.js"

interface GetAdvisoriesInput {
  /** One airport or navaid, or a route's in order. The tool looks the positions up itself. */
  readonly waypoints: readonly WaypointRef[]
}

/**
 * G-AIRMETs, AIRMETs and SIGMETs whose area touches an airport or navaid, or the
 * route between several (padded half a degree). Pass identifiers, never
 * coordinates.
 */
export default async (input: GetAdvisoriesInput, ctx: B4ToolContext): Promise<Advisory[]> => {
  if (input.waypoints.length === 0) throw new Error("getAdvisories needs at least one waypoint")
  const waypoints = await Promise.all(input.waypoints.map((wp) => findWaypoint(wp, ctx.signal)))
  return fetchAdvisoriesNear(routeSamplePoints(waypoints, ADVISORY_SAMPLE_NM), ctx.signal)
}

export const display = {
  icon: "web",
  running: ({ waypoints }) => `Checking advisories for ${waypoints.map((wp) => wp.id).join("–")}`,
  done: (_input, advisories) =>
    advisories.length === 0
      ? "No advisories touch the route"
      : `${advisories.length} advisor${advisories.length === 1 ? "y" : "ies"} touch the route`,
  failed: () => "Couldn't check advisories",
} satisfies ToolDisplay<GetAdvisoriesInput, Advisory[]>
