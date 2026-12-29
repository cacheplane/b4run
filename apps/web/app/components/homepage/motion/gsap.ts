import { gsap } from "gsap"
import { ScrollTrigger } from "gsap/ScrollTrigger"
import { FULL, REDUCE } from "./media"

/**
 * GSAP, for the pinned folder tour alone. Load it with `import()` once the tour
 * can pin: it is 58 KB, and nothing else on the site needs it (`animate.ts`
 * covers a short fade).
 */
export { gsap, ScrollTrigger }

/** Which named queries match, keyed as they were passed to `withMotion`. */
export type MotionConditions = Readonly<Record<string, boolean>>
export type MotionCleanup = () => void

export interface MotionSetup {
  /** Reduced motion: put everything in its final state; start no tweens. */
  readonly reduce: (conditions: MotionConditions) => MotionCleanup | undefined
  /** Motion allowed. */
  readonly full: (conditions: MotionConditions) => MotionCleanup | undefined
}

let registered = false

/** Registers ScrollTrigger once, and only in a browser. Returns whether it can run. */
export function registerScrollTrigger(): boolean {
  if (typeof window === "undefined") return false
  if (!registered) {
    gsap.registerPlugin(ScrollTrigger)
    registered = true
  }
  return true
}

/**
 * Kills every ScrollTrigger and stops the page-wide work registering started:
 * its listeners, its requestAnimationFrame loop, and a 250ms interval that
 * calls the global `requestAnimationFrame`. Islands unmounting revert their own
 * triggers but never stop that interval, and the site never needs to. The web
 * test setup calls this after each jsdom test file, before the environment
 * deletes `requestAnimationFrame`, so the interval cannot fire into a torn-down
 * window. ScrollTrigger stays off for the rest of this module's life.
 */
export function stopScrollTrigger(): void {
  if (!registered) return
  ScrollTrigger.killAll()
  ScrollTrigger.disable()
}

/**
 * Runs `setup.reduce` or `setup.full` for the visitor's motion preference, inside
 * a `gsap.matchMedia()` scoped to `scope`, and runs it again whenever the
 * preference or one of `queries` changes. Tweens and ScrollTriggers a branch
 * creates synchronously are reverted on each change and by the returned
 * cleanup, which a React effect returns.
 */
export function withMotion(
  scope: Element,
  setup: MotionSetup,
  queries: Readonly<Record<string, string>> = {},
): MotionCleanup {
  if (!registerScrollTrigger()) return () => undefined
  const media = gsap.matchMedia(scope)
  media.add({ ...queries, reduce: REDUCE, full: FULL }, (context) => {
    // gsap updates this object in place on every change; hand out a snapshot.
    const conditions: MotionConditions = { ...context.conditions }
    return conditions.reduce ? setup.reduce(conditions) : setup.full(conditions)
  })
  return () => media.revert()
}
