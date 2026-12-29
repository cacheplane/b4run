import { Button } from "../ui/Button"
import styles from "./app-window.module.css"

/** An animation plays while this much of it shows, or it fills this much of the screen. */
const VISIBLE = 1 / 3
export const THRESHOLDS = Array.from({ length: 21 }, (_, index) => index / 20)

export const isShowing = ({
  intersectionRatio,
  intersectionRect,
  rootBounds,
}: IntersectionObserverEntry) =>
  intersectionRatio >= VISIBLE ||
  (rootBounds !== null && intersectionRect.height >= rootBounds.height * VISIBLE)

const GLYPHS = {
  pause: "M7 5.5h3.5v13H7zM13.5 5.5H17v13h-3.5z",
  play: "M8 5.5v13l10.5-6.5Z",
} as const

/** The control under an animation that plays by itself (WCAG 2.2.2). */
export function PauseControl({
  paused,
  subject = "animation",
  onToggle,
}: {
  readonly paused: boolean
  readonly subject?: string
  readonly onToggle: () => void
}) {
  return (
    <div className={styles.control}>
      <Button
        variant="ghost"
        size="icon"
        data-action="pause"
        aria-label={`${paused ? "Play" : "Pause"} the ${subject}`}
        onClick={onToggle}
      >
        <svg viewBox="0 0 24 24" data-ui="icon" aria-hidden="true">
          <path fill="currentColor" d={GLYPHS[paused ? "play" : "pause"]} />
        </svg>
      </Button>
    </div>
  )
}
