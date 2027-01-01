import { createHash } from "node:crypto"
import type { VerdictFloor } from "./forecast/types.js"
import { type FlightPlan, formatFplMessage, parseUtcInstant } from "./fpl.js"
import type { Navlog } from "./navlog.js"

/**
 * What code computed in each conversation, so the next tool can take a
 * reference to it instead of asking the model to copy it.
 *
 * It lives in this process's memory. After a restart, or on another instance,
 * a navlog's id is unknown and the tools say to compute it again. A deployment
 * with several instances would keep this in its database.
 */
export interface ComputedNavlog {
  readonly navlog: Navlog
  readonly floor: VerdictFloor
  readonly computedAtMs: number
}

interface ThreadRecord {
  readonly navlogs: Map<string, ComputedNavlog>
  /** The pilot's words for a departure, and the instant resolveDeparture gave them. */
  readonly departures: Map<string, string>
  usedAtMs: number
}

const threads = new Map<string, ThreadRecord>()

/** A conversation idle this long is forgotten, so the map does not grow forever. */
const FORGET_AFTER_MS = 24 * 60 * 60_000

function recordFor(threadId: string): ThreadRecord {
  const now = Date.now()
  for (const [id, record] of threads) {
    if (now - record.usedAtMs > FORGET_AFTER_MS) threads.delete(id)
  }
  const record = threads.get(threadId) ?? {
    navlogs: new Map(),
    departures: new Map(),
    usedAtMs: now,
  }
  record.usedAtMs = now
  threads.set(threadId, record)
  return record
}

/**
 * A navlog's id: its route, then a digest of its altitude and flight plan. One
 * id can only ever name one flight plan, so the plan an approval card shows for
 * an id is the plan that id files.
 */
export function navlogIdOf(navlog: Pick<Navlog, "altitudeFt" | "flightPlan">): string {
  const plan = navlog.flightPlan
  const digest = createHash("sha256")
    .update(`${navlog.altitudeFt}\n${formatFplMessage(plan)}`)
    .digest("hex")
    .slice(0, 8)
  return `${plan.item13.slice(0, -4)}-${plan.item16.slice(0, -4)}-${digest}`
}

/** Remember a navlog in the conversation it was computed in. Outside one there is nothing to remember. */
export function rememberNavlog(threadId: string | undefined, computed: ComputedNavlog): void {
  if (threadId === undefined) return
  recordFor(threadId).navlogs.set(navlogIdOf(computed.navlog), computed)
}

/** The navlog computed in this conversation under this id. Another conversation's id is refused. */
export function navlogInThread(threadId: string | undefined, navlogId: string): ComputedNavlog {
  const computed = threadId === undefined ? undefined : threads.get(threadId)?.navlogs.get(navlogId)
  if (computed === undefined) {
    throw new Error(
      `no navlog ${navlogId} was computed in this conversation; call computeNavlog and use the navlogId it returns`,
    )
  }
  return computed
}

/**
 * The flight plan an id names, for a tool's display label, which is not told
 * which conversation it is for. Never file from this: use navlogInThread.
 */
export function flightPlanNamed(navlogId: string): FlightPlan | undefined {
  for (const { navlogs } of threads.values()) {
    const computed = navlogs.get(navlogId)
    if (computed !== undefined) return computed.navlog.flightPlan
  }
  return undefined
}

const wordsKey = (departure: string): string => departure.trim().toLowerCase().replace(/\s+/g, " ")

/** Remember what resolveDeparture made of the pilot's words. */
export function rememberDeparture(
  threadId: string | undefined,
  departure: string,
  departureUtc: string,
): void {
  if (threadId === undefined) return
  recordFor(threadId).departures.set(wordsKey(departure), departureUtc)
}

/**
 * The instant the pilot's words mean in this conversation: the one
 * resolveDeparture gave them while it is still ahead, so "tomorrow 1400Z" stays
 * the same day however long the conversation runs; otherwise read them now.
 */
export function departureInThread(
  threadId: string | undefined,
  departure: string,
  now: () => number,
): string {
  const resolved =
    threadId === undefined ? undefined : threads.get(threadId)?.departures.get(wordsKey(departure))
  if (resolved !== undefined && Date.parse(resolved) >= now()) return resolved
  return parseUtcInstant(departure, now).toISOString()
}
