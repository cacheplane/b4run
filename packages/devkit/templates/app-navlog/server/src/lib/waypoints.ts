import { findAirport } from "./airports.js"
import { findNavaid } from "./navaids.js"
import type { NavlogWaypoint } from "./navlog.js"

/**
 * How a tool is given a waypoint: its identifier and, when known, whether it is
 * an airport or a navaid. Never its coordinates. A model copying a latitude
 * from one result into the next call can change a digit, and nothing downstream
 * can tell. An identifier is looked up, and the answer names what was found. A
 * navaid identifier can be used more than once: the snapshot keeps one record
 * for it, a VOR before an NDB (`navaids.ts`).
 */
export interface WaypointRef {
  readonly id: string
  readonly kind?: "airport" | "navaid"
}

/**
 * A waypoint's position, elevation and variation, from the records lookupAirport
 * and lookupNavaid read: aviationweather.gov for an airport, the bundled
 * snapshot for a navaid. An identifier with no kind is tried as an airport first.
 */
export async function findWaypoint(
  ref: WaypointRef,
  signal?: AbortSignal,
): Promise<NavlogWaypoint> {
  const id = ref.id.trim().toUpperCase()
  if (ref.kind !== "navaid") {
    const airport = await findAirport(id, signal)
    if (airport) {
      const { lat, lon, elevationFt, magneticVariationDeg } = airport
      return { id: airport.id, kind: "airport", lat, lon, elevationFt, magneticVariationDeg }
    }
    if (ref.kind === "airport") throw new Error(`no airport record for ${id}`)
  }
  const navaid = findNavaid(id)
  if (!navaid) throw new Error(`no airport or navaid record for ${id}`)
  const { lat, lon, magneticVariationDeg } = navaid
  return { id: navaid.id, kind: "navaid", lat, lon, magneticVariationDeg }
}
