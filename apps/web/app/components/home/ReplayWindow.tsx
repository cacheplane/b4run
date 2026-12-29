"use client"
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react"
import { type MotionStep, play } from "../homepage/motion/animate"
import { Button } from "../ui/Button"
import styles from "./app-window.module.css"
import { DemoFoot } from "./DemoFoot"
import { FINISHED, type Moment, WindowPicture } from "./WindowPicture"

interface Step extends Moment {
  readonly caption: string
  /** Milliseconds until the next step. */
  readonly hold: number
}

const testing = (seconds: number) => ({ text: "npm test", seconds, isCommand: true }) as const

/* The last minute of the run, each step as b4app draws it (WorkCard, TurnPlan and
   BackgroundTasksContent): the step at work has one line under it, the command in
   progress or "Working"; a task has its tile from the moment it starts; a thread
   that asks leaves the working rows for a card. The tests are still running at the
   end, as they are in the finished picture. */
export const RUN: readonly Step[] = [
  {
    before: 59,
    step: 0,
    doing: { text: "Working" },
    replied: false,
    asked: false,
    caption: "The agent lists its steps and starts on the first.",
    hold: 1200,
  },
  {
    before: 52,
    step: 1,
    doing: { text: "Editing greet.ts", seconds: 0 },
    replied: false,
    asked: false,
    caption: "It ticks off a step and goes on to the next.",
    hold: 1200,
  },
  {
    before: 45,
    step: 1,
    doing: { text: "Working" },
    replied: true,
    asked: false,
    caption: "The greeting tool is written, and it says so.",
    hold: 1200,
  },
  {
    before: 41,
    step: 2,
    doing: testing(0),
    replied: true,
    asked: false,
    caption: "It runs the tests. Time is sped up here.",
    hold: 800,
  },
  {
    before: 27,
    step: 2,
    doing: testing(14),
    replied: true,
    asked: false,
    caption: "It runs the tests. Time is sped up here.",
    hold: 600,
  },
  {
    before: 14,
    step: 2,
    doing: testing(27),
    replied: true,
    asked: false,
    caption: "It runs the tests. Time is sped up here.",
    hold: 600,
  },
  {
    ...FINISHED,
    caption: "The tests are running, and another thread needs you.",
    hold: 0,
  },
]
const LAST = RUN.length - 1
const CAPTIONS = [...new Set(RUN.map(({ caption }) => caption))]

const PARTS = "[data-part], [data-thread], [data-card]"
const nameOf = ({ dataset }: HTMLElement) => dataset.part ?? dataset.thread ?? "approval"

/** Where every movable piece is now, in the window's own terms. */
function places(root: HTMLElement) {
  const origin = root.getBoundingClientRect()
  return new Map(
    [...root.querySelectorAll<HTMLElement>(PARTS)].map((part) => {
      const { left, top } = part.getBoundingClientRect()
      return [nameOf(part), { x: left - origin.left, y: top - origin.top, part }] as const
    }),
  )
}

/**
 * The app window with a control that replays the run behind it. The window opens
 * on the finished picture and never plays by itself; a press takes it back a
 * minute and steps it forward to that same picture. Its height is fixed at the
 * widths that show the control, so the page under it stays put.
 *
 * Under reduced motion a press still replays, since it was asked for, but each
 * step appears without moving.
 */
export function ReplayWindow({ code }: { readonly code: ReactNode }) {
  const rootRef = useRef<HTMLDivElement>(null)
  // Where the pieces were before the step on screen; null until there is a run.
  const fromRef = useRef<ReturnType<typeof places> | null>(null)
  // `run` counts presses, so one during the first step begins it again.
  const [{ run, step }, setAt] = useState({ run: 0, step: LAST })
  const [announced, setAnnounced] = useState(false)

  function show(next: { run: number; step: number }) {
    if (rootRef.current) fromRef.current = places(rootRef.current)
    setAnnounced(next.step === LAST)
    setAt(next)
  }

  // Hold each step, and hold it afresh after a hidden tab comes back.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `show` reads only refs and setters.
  useEffect(() => {
    if (step === LAST) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const wait = () => {
      clearTimeout(timer)
      if (!document.hidden)
        timer = setTimeout(() => show({ run, step: step + 1 }), RUN[step]?.hold ?? 0)
    }
    wait()
    document.addEventListener("visibilitychange", wait)
    return () => {
      clearTimeout(timer)
      document.removeEventListener("visibilitychange", wait)
    }
  }, [run, step])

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
  }, [run, step])

  const now = RUN[step] ?? FINISHED
  return (
    <>
      <div ref={rootRef}>
        <WindowPicture moment={now} code={code} />
      </div>
      <div className={styles.replay}>
        <DemoFoot text={RUN[step]?.caption ?? ""} texts={CAPTIONS}>
          <Button
            variant="secondary"
            size="sm"
            data-action="replay"
            onClick={() => show({ run: run + 1, step: 0 })}
          >
            Replay this run
          </Button>
        </DemoFoot>
        <p className="sr-only" role="status">
          {announced ? "The run has finished replaying." : ""}
        </p>
      </div>
    </>
  )
}
