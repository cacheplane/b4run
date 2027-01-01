import type { B4ToolContext, ToolDisplay } from "@b4run/sdk"
import { type Airport, findAirport } from "../lib/airports.js"

export type { Airport } from "../lib/airports.js"

/**
 * Look up an airport by ICAO or FAA identifier: coordinates, field elevation,
 * magnetic variation, frequencies and runways, from the FAA record served by
 * aviationweather.gov.
 */
export default async (input: { readonly id: string }, ctx: B4ToolContext): Promise<Airport> => {
  const airport = await findAirport(input.id, ctx.signal)
  if (!airport) throw new Error(`no airport record for ${input.id.trim().toUpperCase()}`)
  return airport
}

export const display = {
  icon: "web",
  running: ({ id }) => `Looking up ${id.toUpperCase()}`,
  // The airport's details in parentheses: two calls merge as "Looked up KSTP and KRST".
  done: ({ id }, airport) =>
    `Looked up ${id.toUpperCase()} (${airport.name}, field elevation ${airport.elevationFt} ft)`,
  failed: ({ id }) => `Couldn't find ${id.toUpperCase()}`,
} satisfies ToolDisplay<{ readonly id: string }, Airport>
