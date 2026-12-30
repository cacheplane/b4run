"use client"
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react"
import { type MotionStep, play } from "../homepage/motion/animate"
import { REDUCE } from "../homepage/motion/media"
import styles from "./app-window.module.css"
import { Controls, isShowing, PauseButton, THRESHOLDS } from "./playback"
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

const PARTS = "[data-part], [data-thread], [data-card]"
const nameOf = ({ dataset }: HTMLElement) => dataset.part ?? dataset.thread ?? "approval"

/** Follow the existing run. Narrow windows omit the code and Background panel. */
function cue(moment: Moment) {
  if (moment.asked) return "approval"
  if (moment.tested && moment.before <= 30) return "background"
  if (moment.replied && !moment.tested) return "reply"
  return moment.step
}

function Pointer({ target, playing }: { target: ReturnType<typeof cue>; playing: boolean }) {
  const ref = useRef<SVGSVGElement>(null)
  useLayoutEffect(() => {
    const pointer = ref.current
    const root = pointer?.parentElement
    if (!root || !pointer) return
    const position = () => {
      const find = (selector: string) => root.querySelector<HTMLElement>(selector)
      const visible = (selector: string) => {
        const part = find(selector)
        return part?.getClientRects().length ? part : null
      }
      const part =
        target === "approval"
          ? find('[data-card] [data-tone="ink"]')
          : target === "reply"
            ? (visible('[data-part="code"]') ?? find('[data-part="reply"]'))
            : target === "background"
              ? (visible('[data-part="npm test"]') ?? find('[data-state="running"]'))
              : find('[data-state="running"]')
      if (!part) return
      const box = part.getBoundingClientRect()
      const origin = root.getBoundingClientRect()
      const x = target === "approval" ? box.width * 0.74 : Math.min(box.width - 26, 198)
      const y =
        target === "approval"
          ? box.height * 0.75
          : target === "reply"
            ? part.dataset.part === "code"
              ? 12
              : box.height
            : box.height * 0.55
      pointer.style.transform = `translate(${box.left - origin.left + x}px, ${box.top - origin.top + y}px)`
    }
    position()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(position)
    observer.observe(root)
    return () => observer.disconnect()
  }, [target])

  useLayoutEffect(() => {
    for (const move of ref.current?.getAnimations?.() ?? []) {
      if (playing) move.play()
      else move.pause()
    }
  }, [playing])

  return (
    <svg
      ref={ref}
      className={styles.pointer}
      aria-hidden="true"
      width="24"
      height="31"
      viewBox="0 0 24 31"
    >
      <path
        d="M1 1v25l6.5-6.3 4.5 10 6-2.7-4.6-10H22Z"
        fill="#111"
        stroke="white"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
    </svg>
  )
}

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
  const [started, setStarted] = useState(false)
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
      setStarted(false)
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
      setStarted(true)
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
      <div ref={rootRef} className={styles.scene} data-started={started || undefined}>
        {started && <Pointer target={cue(RUN[step] ?? FINISHED)} playing={playing} />}
        <WindowPicture moment={RUN[step] ?? FINISHED} code={code} />
      </div>
      <Controls>
        <PauseButton paused={paused} onToggle={() => setPaused(!paused)} />
      </Controls>
    </div>
  )
}
