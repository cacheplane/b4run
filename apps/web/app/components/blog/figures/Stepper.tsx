"use client"

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react"
import { REDUCE } from "../../homepage/motion/media"
import { Button } from "../../ui/Button"
import styles from "./figures.module.css"

/** How long each step stays up while playing. */
const STEP_MS = 900

const prefersReduced = () => window.matchMedia(REDUCE).matches
const watchReduced = (onChange: () => void) => {
  const query = window.matchMedia(REDUCE)
  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}

/**
 * Where a figure is in a fixed sequence of `length` steps. It opens on `initial`,
 * the last step by default, which is also what shows without JavaScript; `reset`
 * goes back there and `restart` goes to the first step. `play` walks the steps
 * from the first, wherever it was; under reduced motion it goes straight to the
 * last. `canPlay` is false where that would change nothing.
 */
export function useStepper(length: number, initial?: number) {
  const last = Math.max(0, length - 1)
  const clamp = (index: number) => Math.min(last, Math.max(0, index))
  const opening = clamp(initial ?? last)
  // Undefined until the reader moves, so the opening step follows the props.
  const [position, setPosition] = useState<number>()
  const [playing, setPlaying] = useState(false)
  const index = clamp(position ?? opening)
  const reduced = useSyncExternalStore(watchReduced, prefersReduced, () => false)

  useEffect(() => {
    if (!playing) return
    const timer = setTimeout(() => {
      setPosition(index + 1)
      if (index + 1 >= last) setPlaying(false)
    }, STEP_MS)
    return () => clearTimeout(timer)
  }, [playing, index, last])

  const moveBy = (delta: number) => {
    setPlaying(false)
    setPosition((from) => clamp(clamp(from ?? opening) + delta))
  }
  const jumpTo = (to: number | undefined) => {
    setPlaying(false)
    setPosition(to)
  }

  return {
    index,
    length,
    atStart: index === 0,
    atEnd: index === last,
    next: () => moveBy(1),
    back: () => moveBy(-1),
    reset: () => jumpTo(undefined),
    restart: () => jumpTo(0),
    playing,
    canPlay: last > 0 && !(reduced && index === last),
    play: () => {
      if (last === 0 || reduced) return jumpTo(last)
      setPosition(0)
      setPlaying(true)
    },
    stop: () => setPlaying(false),
  }
}

interface StepperControlsProps {
  readonly stepper: ReturnType<typeof useStepper>
  /** What the current step is, after "Step 2 of 5: ". */
  readonly label: string
}

/** The buttons for `useStepper`, and a line that says which step is showing. */
export function StepperControls({ stepper, label }: StepperControlsProps) {
  const { index, length, atStart, atEnd, playing, canPlay } = stepper
  const backRef = useRef<HTMLButtonElement>(null)
  const nextRef = useRef<HTMLButtonElement>(null)
  const focused = useRef<HTMLButtonElement>(null)

  // A button that disables itself at an end, by a press or as Play finishes, drops
  // the keyboard's place, so focus goes to the one that leads back from there. The
  // browser has already taken focus off it by now, so the last one is remembered.
  useLayoutEffect(() => {
    if (!focused.current?.disabled) return
    focused.current = null
    if (atEnd) backRef.current?.focus()
    else if (atStart) nextRef.current?.focus()
  })

  const step = `Step ${index + 1} of ${length}: ${label}`
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it only notes which button has focus.
    <div
      className={styles.controls}
      onFocus={({ target }) => {
        focused.current = target instanceof HTMLButtonElement ? target : null
      }}
      onBlur={({ target }) => {
        // Losing focus by being disabled is not the reader leaving.
        if (!(target instanceof HTMLButtonElement && target.disabled)) focused.current = null
      }}
    >
      <Button variant="secondary" size="sm" disabled={atStart} onClick={stepper.restart}>
        Start over
      </Button>
      <Button ref={backRef} variant="secondary" size="sm" disabled={atStart} onClick={stepper.back}>
        Back
      </Button>
      <Button ref={nextRef} variant="secondary" size="sm" disabled={atEnd} onClick={stepper.next}>
        Next
      </Button>
      <Button
        variant="secondary"
        size="sm"
        disabled={!canPlay}
        onClick={playing ? stepper.stop : stepper.play}
      >
        {playing ? "Stop" : "Play"}
      </Button>
      {/* Two copies: the visible one follows every step, the announced one stays
          quiet while Play runs and speaks once at the end. */}
      <p aria-hidden="true">{step}</p>
      <p role="status" className="sr-only">
        {playing ? "" : step}
      </p>
    </div>
  )
}
