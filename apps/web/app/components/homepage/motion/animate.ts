import { REDUCE } from "./media"

/** The `--ease-out` token, which a Web Animation cannot read from CSS. */
export const EASE_OUT = "cubic-bezier(0.22, 1, 0.36, 1)"

export interface MotionStep {
  readonly targets: Iterable<Element>
  readonly from: Keyframe
  readonly to: Keyframe
  /** In milliseconds. */
  readonly duration: number
  readonly delay?: number
  readonly easing?: string
}

export type StopMotion = () => void

/**
 * Decorates a state that is already final: runs each step with the Web
 * Animations API and returns a function that stops them all. Nothing is written
 * to an element's `style`, so stopping always shows the final state.
 *
 * Under reduced motion, or without the API, it does nothing; if the visitor asks
 * for less motion while a step runs, every step stops.
 */
export function play(steps: readonly MotionStep[]): StopMotion {
  if (typeof window.matchMedia !== "function") return () => undefined
  const reduce = window.matchMedia(REDUCE)
  if (reduce.matches) return () => undefined
  const running: Animation[] = []
  for (const { targets, from, to, duration, delay = 0, easing = EASE_OUT } of steps) {
    for (const target of targets) {
      if (typeof target.animate !== "function") continue
      // `backwards` holds the first frame through the delay.
      running.push(target.animate([from, to], { duration, delay, easing, fill: "backwards" }))
    }
  }
  const stop = () => {
    reduce.removeEventListener("change", onChange)
    for (const animation of running) animation.cancel()
  }
  const onChange = () => {
    if (reduce.matches) stop()
  }
  reduce.addEventListener("change", onChange)
  return stop
}
