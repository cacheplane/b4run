import type { ReactNode } from "react"
import { Button } from "../ui/Button"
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

const SPEAKER = <path fill="currentColor" d="M4 9.5v5h3.5L12 18.5V5.5L7.5 9.5z" />
const GLYPHS = {
  pause: <path fill="currentColor" d="M7 5.5h3.5v13H7zM13.5 5.5H17v13h-3.5z" />,
  play: <path fill="currentColor" d="M8 5.5v13l10.5-6.5Z" />,
  subtitles: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path d="M7 15h6M16 15h1M7 11.5h2M12 11.5h5" />
    </>
  ),
  subtitlesOff: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path d="M4 20 20 4" />
    </>
  ),
  sound: (
    <>
      {SPEAKER}
      <path d="M15 9a4.2 4.2 0 0 1 0 6M17.5 6.5a7.8 7.8 0 0 1 0 11" />
    </>
  ),
  soundOff: (
    <>
      {SPEAKER}
      <path d="m15.5 9.5 5 5M20.5 9.5l-5 5" />
    </>
  ),
} as const

/** The row under an animation that plays by itself. */
export function Controls({ children }: { readonly children: ReactNode }) {
  return <div className={styles.control}>{children}</div>
}

export function Glyph({ name }: { readonly name: keyof typeof GLYPHS }) {
  return (
    <svg viewBox="0 0 24 24" data-ui="icon" aria-hidden="true">
      {GLYPHS[name]}
    </svg>
  )
}

export function ControlButton({
  glyph,
  label,
  pressed,
  onClick,
}: {
  readonly glyph: keyof typeof GLYPHS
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
