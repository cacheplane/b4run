import type { B4ToolContext, ToolDisplay } from "@b4run/sdk"
import { parseUtcInstant } from "../lib/fpl.js"
import { rememberDeparture } from "../lib/thread-navlogs.js"

export interface ResolvedDeparture {
  /** The departure as an ISO 8601 UTC instant. */
  readonly departureUtc: string
  /** Hours from now to the departure, to one decimal. */
  readonly hoursAhead: number
}

/**
 * Resolve the pilot's departure time once, before anything uses it: an ISO
 * 8601 UTC instant, a UTC clock time such as 1500Z (its next occurrence), or
 * "tomorrow 1500Z" / "today 1500Z". Pass the same words to computeNavlog, which
 * times the flight from the instant resolved here. Never work out a date or an
 * hours-ahead figure yourself.
 */
export default async (
  input: { readonly departure: string },
  ctx: B4ToolContext,
): Promise<ResolvedDeparture> => {
  const departure = parseUtcInstant(input.departure)
  const departureUtc = departure.toISOString()
  rememberDeparture(ctx.threadId, input.departure, departureUtc)
  const hoursAhead = Math.round(((departure.getTime() - Date.now()) / 3_600_000) * 10) / 10
  return { departureUtc, hoursAhead }
}

export const display = {
  icon: "tool",
  running: ({ departure }) => `Resolving the departure time ${departure}`,
  done: (_input, out) =>
    `Departure ${out.departureUtc.slice(0, 16).replace("T", " ")}Z, ${out.hoursAhead} h ahead`,
  failed: ({ departure }) => `Couldn't read the departure time "${departure}"`,
} satisfies ToolDisplay<{ readonly departure: string }, ResolvedDeparture>
