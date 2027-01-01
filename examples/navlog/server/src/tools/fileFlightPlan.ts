import type { B4ToolContext, ToolDisplay } from "@b4run/sdk"
import { assertFlightPlan, formatFplMessage, withPilotItems } from "../lib/fpl.js"
import { flightPlanNamed, navlogInThread } from "../lib/thread-navlogs.js"

/** A reference to the computed navlog, and the items only the pilot can give. */
export interface FileFlightPlanInput {
  /** The navlogId computeNavlog returned in this conversation. */
  readonly navlogId: string
  /** Only when the pilot gives a number other than the navlog's. */
  readonly personsOnBoard?: number
  /** Only when the pilot asks for remarks. */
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

/**
 * Record the ICAO flight plan of a computed navlog in the workspace. Code fills
 * in every item from that navlog, and refuses one with a NO-GO verdict floor or
 * weather over an hour old. This writes the FPL message to flight-plans/; it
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
      `this navlog's weather was fetched ${ageMin} minutes ago, and a plan is filed on weather under ${MAX_NAVLOG_AGE_MIN} minutes old; compute the navlog again, brief the pilot on it, and file that one`,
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
 * The plan in one line, for the approval card's title. The route comes last:
 * the runtime cuts a long label at 120 characters.
 */
function planLine(input: FileFlightPlanInput): string | undefined {
  const computed = flightPlanNamed(input.navlogId)
  if (computed === undefined) return undefined
  const { item7, item13, item15, item16, item18, item19 } = withPilotItems(computed, input)
  return [item7, item13, item16, item18.split(" ")[0], item19, item15].join(" ")
}

export const display = {
  icon: "write",
  // An infinitive: the approval card reads "The agent wants to <running>". The
  // values come from the computed navlog, so the card shows what will be filed.
  running: (input) =>
    `File ${planLine(input) ?? `${input.navlogId}, which names no computed navlog`}`,
  done: (_input, out) => `Recorded the flight plan at ${out.path} (not transmitted)`,
  failed: (_input, error) => `Didn't record the flight plan: ${error}`,
} satisfies ToolDisplay<FileFlightPlanInput, FiledFlightPlan>
