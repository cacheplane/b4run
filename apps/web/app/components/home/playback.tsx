import type { ReactNode } from "react"
import { Button } from "../ui/Button"
import { Icon } from "../ui/Icon"
import styles from "./app-window.module.css"

/** An animation plays while this much of it shows, or it fills this much of the screen. */
const VISIBLE = 1 / 3
export const THRESHOLDS = Array.from({ length: 21 }, (_, index) => index / 20)

/* What is `display: none` has no height, and Chromium then gives the screen none
   either, so no height never counts as filling it. */
export const isShowing = ({
  intersectionRatio,
  intersectionRect,
  rootBounds,
}: IntersectionObserverEntry) =>
  intersectionRatio >= VISIBLE ||
  (rootBounds !== null &&
    intersectionRect.height > 0 &&
    intersectionRect.height >= rootBounds.height * VISIBLE)

type PlaybackGlyph = "pause" | "play" | "subtitles" | "subtitlesOff" | "sound" | "soundOff"

/** The row under an animation that plays by itself. */
export function Controls({ children }: { readonly children: ReactNode }) {
  return <div className={styles.control}>{children}</div>
}

export function Glyph({ name }: { readonly name: PlaybackGlyph }) {
  return <Icon name={name} />
}

export function ControlButton({
  glyph,
  label,
  pressed,
  onClick,
}: {
  readonly glyph: PlaybackGlyph
  readonly label: string
  readonly pressed?: boolean
  readonly onClick: () => void
}) {
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      {...(pressed === undefined ? {} : { "aria-pressed": pressed })}
      onClick={onClick}
    >
      <Glyph name={glyph} />
    </Button>
  )
}

/** Pause and play, which anything that moves by itself has to offer (WCAG 2.2.2). */
export function PauseButton({
  paused,
  subject = "animation",
  onToggle,
}: {
  readonly paused: boolean
  readonly subject?: string
  readonly onToggle: () => void
}) {
  return (
    <ControlButton
      glyph={paused ? "play" : "pause"}
      label={`${paused ? "Play" : "Pause"} the ${subject}`}
      onClick={onToggle}
    />
  )
}
