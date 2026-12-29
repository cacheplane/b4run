"use client"
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react"
import { type MotionStep, play } from "../homepage/motion/animate"
import { REDUCE } from "../homepage/motion/media"
import { Button } from "../ui/Button"
import styles from "./app-window.module.css"
import { FINISHED, type Moment, WindowPicture } from "./WindowPicture"

interface Step extends Moment {
  /** Milliseconds until the next step. */
  readonly hold: number
}

/* The last minute of the run, each step as b4app draws it (WorkCard, TurnPlan and
   BackgroundTasksContent): the step at work has one line under it, the command in
   progress or "Working"; a task has its tile from the moment it starts; a thread
   that asks leaves the working rows for a card. The clocks run fast. The tests are
   still running at the end, as they are in the finished picture. */
const START = { replied: false, tested: false, asked: false }
export const RUN: readonly Step[] = [
  { ...START, before: 59, step: 0, doing: { text: "Working" }, hold: 1200 },
  ...[0, 2, 4].map((seconds) => ({
    ...START,
    before: 52 - seconds,
    step: 1,
    doing: { text: "Editing greet.ts", seconds },
    hold: 400,
  })),
  { ...START, before: 45, step: 1, doing: { text: "Working" }, replied: true, hold: 1200 },
  ...[0, 5, 11, 17, 23, 29, 35].map((seconds) => ({
    before: 41 - seconds,
    step: 2,
    doing: { text: "npm test", seconds, isCommand: true } as const,
    replied: true,
    tested: true,
    asked: false,
    hold: 300,
  })),
  { ...FINISHED, hold: 4000 },
]
const LAST = RUN.length - 1

/** How long the finished picture stands when the window comes into view. */
export const LEAD = 800

/** The window plays while this much of it shows, or it fills this much of the screen. */
const VISIBLE = 1 / 3
const THRESHOLDS = Array.from({ length: 21 }, (_, index) => index / 20)

const isShowing = ({
  intersectionRatio,
  intersectionRect,
  rootBounds,
}: IntersectionObserverEntry) =>
  intersectionRatio >= VISIBLE ||
  (rootBounds !== null && intersectionRect.height >= rootBounds.height * VISIBLE)

const PARTS = "[data-part], [data-thread], [data-card]"
const nameOf = ({ dataset }: HTMLElement) => dataset.part ?? dataset.thread ?? "approval"

/** Where every piece in view is now, in the window's own terms. */
function places(root: HTMLElement) {
  const origin = root.getBoundingClientRect()
  return new Map(
    [...root.querySelectorAll<HTMLElement>(PARTS)]
      .filter((part) => getComputedStyle(part).visibility !== "hidden")
      .map((part) => {
        const { left, top } = part.getBoundingClientRect()
        return [nameOf(part), { x: left - origin.left, y: top - origin.top, part }] as const
      }),
  )
}

const GLYPHS = {
  pause: "M7 5.5h3.5v13H7zM13.5 5.5H17v13h-3.5z",
  play: "M8 5.5v13l10.5-6.5Z",
} as const

/**
 * The app window, playing the run behind its picture over and over. The server
 * draws the finished picture, and the run ends in it each time. It plays only
 * while it is on screen in a visible tab and has not been paused, and goes on
 * from the step it stopped at. No step changes the size of anything.
 *
 * Under reduced motion, and without JavaScript, it is the finished picture alone.
 */
export function LiveWindow({ code }: { readonly code: ReactNode }) {
  const rootRef = useRef<HTMLDivElement>(null)
  // Where the pieces were before the step on screen; null until one has moved.
  const fromRef = useRef<ReturnType<typeof places> | null>(null)
  const heldRef = useRef(true)
  const [step, setStep] = useState(LAST)
  const [showing, setShowing] = useState(false)
  const [paused, setPaused] = useState(false)
  const playing = showing && !paused

  useEffect(() => {
    const root = rootRef.current
    if (!root || typeof IntersectionObserver === "undefined") return
    const reduce = window.matchMedia(REDUCE)
    let inView = false
    const update = () => {
      setShowing(inView && !document.hidden && !reduce.matches)
      if (!reduce.matches) return
      fromRef.current = null
      setStep(LAST)
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1)
        if (!entry) return
        inView = isShowing(entry)
        update()
      },
      { threshold: THRESHOLDS },
    )
    observer.observe(root)
    document.addEventListener("visibilitychange", update)
    reduce.addEventListener("change", update)
    return () => {
      observer.disconnect()
      document.removeEventListener("visibilitychange", update)
      reduce.removeEventListener("change", update)
    }
  }, [])

  useEffect(() => {
    if (!playing) {
      heldRef.current = true
      return
    }
    const hold = step === LAST && heldRef.current ? LEAD : (RUN[step]?.hold ?? 0)
    const timer = setTimeout(() => {
      heldRef.current = false
      if (rootRef.current) fromRef.current = places(rootRef.current)
      setStep(step === LAST ? 0 : step + 1)
    }, hold)
    return () => clearTimeout(timer)
  }, [playing, step])

  // As in the app: what stays slides to its new place, what is new fades in, and
  // what is gone is gone at once.
  // biome-ignore lint/correctness/useExhaustiveDependencies: Runs after each step is drawn.
  useLayoutEffect(() => {
    const root = rootRef.current
    const from = fromRef.current
    if (!root || !from) return
    const steps: MotionStep[] = []
    for (const [name, { x, y, part }] of places(root)) {
      const old = from.get(name)
      const dx = (old?.x ?? x) - x
      const dy = (old?.y ?? y) - y
      const across = Math.abs(dx) > 0.5
      const down = Math.abs(dy) > 0.5
      // A tile that wraps to another row would cross its neighbours, so it fades.
      if (!old || (across && down))
        steps.push({
          targets: [part],
          from: { opacity: 0 },
          to: { opacity: 1 },
          duration: 240,
          delay: 80,
        })
      else if (across || down)
        steps.push({
          targets: [part],
          from: { transform: `translate(${dx}px, ${dy}px)` },
          to: { transform: "none" },
          duration: 320,
        })
    }
    return play(steps)
  }, [step])

  return (
    <div className={styles.live} {...(playing ? { "data-playing": "" } : {})}>
      <div ref={rootRef}>
        <WindowPicture moment={RUN[step] ?? FINISHED} code={code} />
      </div>
      <div className={styles.control}>
        <Button
          variant="ghost"
          size="icon"
          data-action="pause"
          aria-label={paused ? "Play the animation" : "Pause the animation"}
          onClick={() => setPaused(!paused)}
        >
          <svg viewBox="0 0 24 24" data-ui="icon" aria-hidden="true">
            <path fill="currentColor" d={GLYPHS[paused ? "play" : "pause"]} />
          </svg>
        </Button>
      </div>
    </div>
  )
}
