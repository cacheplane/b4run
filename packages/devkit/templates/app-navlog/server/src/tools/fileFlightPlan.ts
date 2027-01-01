import type { B4ToolContext, ToolDisplay } from "@b4run/sdk"
import { assertFlightPlan, flightPlanLine, formatFplMessage, withPilotItems } from "../lib/fpl.js"
import { navlogInThread, navlogNamed, shownNavlogId } from "../lib/thread-navlogs.js"

/** A reference to the computed navlog, and the items only the pilot can give. */
export interface FileFlightPlanInput {
  /** The navlogId computeNavlog returned in this conversation. */
  readonly navlogId: string
  /** Only when the pilot gives a number other than the navlog's. */
  readonly personsOnBoard?: number
  /** Only when the pilot asks for remarks, in capitals: they are filed exactly as given. */
  readonly remarks?: string
}

export interface FiledFlightPlan {
  readonly status: "recorded"
  readonly path: string
  readonly transmitted: false
}

/**
 * How old a navlog may be when it is filed. METARs are issued hourly, so after
 * an hour its weather, and the verdict floor computed from it, is out of date.
 */
const MAX_NAVLOG_AGE_MIN = 60

const hasDeparted = ({ departureTimeUtc }: { readonly departureTimeUtc: string }): boolean =>
  Date.parse(departureTimeUtc) < Date.now()

/**
 * Record the ICAO flight plan of a computed navlog in the workspace. Code fills
 * in every item from that navlog, and refuses one with a NO-GO verdict floor,
 * one computed 60 minutes ago or more, or a departure that has passed. This writes the FPL message to flight-plans/; it
 * does not transmit to a filing service. The route approves every call
 * (tools.approve with allowAlways: false), so a person confirms each filing
 * before anything is written; no standing "Always allow" can skip it.
 */
export default async (input: FileFlightPlanInput, ctx: B4ToolContext): Promise<FiledFlightPlan> => {
  const { navlog, floor, computedAtMs } = navlogInThread(ctx.threadId, input.navlogId)
  if (floor.level === "NO-GO") {
    throw new Error(
      `the verdict floor is NO-GO, so this plan cannot be filed: ${floor.reasons.join("; ")}`,
    )
  }
  const ageMin = Math.floor((Date.now() - computedAtMs) / 60_000)
  if (ageMin >= MAX_NAVLOG_AGE_MIN) {
    throw new Error(
      `this navlog was computed ${ageMin} minutes ago, and only one computed under ${MAX_NAVLOG_AGE_MIN} minutes ago can be filed; compute the navlog again, brief the pilot on it, and file that one`,
    )
  }
  if (hasDeparted(navlog)) {
    throw new Error(
      `this navlog's departure, ${navlog.departureTimeUtc}, has passed; ask the pilot for a new time and compute the navlog again`,
    )
  }
  const plan = withPilotItems(navlog.flightPlan, input)
  assertFlightPlan(plan)
  const dof = plan.item18.slice(4, 10)
  const path = `flight-plans/${dof}-${plan.item13.slice(0, 4)}-${plan.item16.slice(0, 4)}.txt`
  await ctx.fs.writeFile(path, `${formatFplMessage(plan)}\n`)
  return { status: "recorded", path, transmitted: false }
}

/**
 * What the approval card says will be filed: every item code built, in full
 * (computeNavlog keeps a route short enough to fit). When the call can only
 * fail, the card says that first. It cannot say so for the floor, the age or
 * another conversation's navlog: a label is not told its conversation, so those
 * are checked when the call runs.
 */
function filingLine(input: FileFlightPlanInput): string {
  const navlog = navlogNamed(input.navlogId)
  if (navlog === undefined) {
    return `File nothing: no computed navlog ${shownNavlogId(input.navlogId)}`
  }
  if (hasDeparted(navlog)) {
    return `File nothing: the departure, ${navlog.departureTimeUtc}, has passed`
  }
  const plan = withPilotItems(navlog.flightPlan, input)
  try {
    assertFlightPlan(plan)
  } catch (error) {
    return `File nothing: ${error instanceof Error ? error.message : String(error)}`
  }
  return `File ${flightPlanLine(plan)}`
}

export const display = {
  icon: "write",
  // An infinitive: the approval card reads "The agent wants to <running>". The
  // values come from the computed navlog, so the card shows what will be filed.
  running: filingLine,
  done: (_input, out) => `Recorded the flight plan at ${out.path} (not transmitted)`,
  failed: (_input, error) => `Didn't record the flight plan: ${error}`,
} satisfies ToolDisplay<FileFlightPlanInput, FiledFlightPlan>
