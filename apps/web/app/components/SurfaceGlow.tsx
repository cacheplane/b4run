import { useId, useLayoutEffect, useRef, useState } from "react"
import styles from "./surface-glow.module.css"

// Approximate the app's horizon with local clock time. Keep the spot within
// the trigger so it still points to the open menu, even on the wide Docs panel.
export function localSky(date: Date) {
  const hour = date.getHours() + date.getMinutes() / 60
  const distance = Math.abs(hour - 12)
  const daylight = Math.min(1, Math.max(0, 7.5 - distance))
  const spot = 0.5 + Math.max(-0.3, Math.min(0.3, (hour - 12) / 20)) * daylight
  let tone = "day"
  if (distance >= 7.5) tone = "night"
  else if (distance >= 6.5) tone = hour < 12 ? "early-morning" : "dusk"
  else if (distance >= 5.5) tone = hour < 12 ? "sunrise" : "sunset"
  else if (distance >= 4) tone = "gold"
  return { spot, tone }
}

export type GlowFrame = { width: number; height: number; anchor: number; tone: string }

type Surface = "search" | "homebrew" | "actions"

// Observe the overlay itself so changing results and wrapped commands resize
// the path without remounting it or replaying the animation.
export function SurfaceGlow({ surface }: { surface: Surface }) {
  const bounds = useRef<HTMLSpanElement>(null)
  const [frame, setFrame] = useState<GlowFrame | null>(null)
  useLayoutEffect(() => {
    const node = bounds.current
    if (!node || typeof ResizeObserver === "undefined") return
    const { tone, spot } = localSky(new Date())
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return
      const { width, height } = entry.contentRect
      if (!width || !height) return
      const start = surface === "search" ? Math.min(130, width / 2) : width - 32
      const anchor = Math.min(width - 20, start + (spot - 0.5) * 40)
      setFrame({ width, height, anchor, tone })
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [surface])
  return (
    <span
      ref={bounds}
      aria-hidden="true"
      data-glow={surface}
      className={surface === "actions" ? `${styles.bounds} ${styles.short}` : styles.bounds}
    >
      {frame && <BorderGlow {...frame} surface={surface} />}
    </span>
  )
}

export function BorderGlow({
  width,
  height,
  anchor,
  tone,
  surface = "nav",
}: GlowFrame & { surface?: Surface | "nav" }) {
  const id = useId()
  // Follow the card, frame or menu radius, inset half a pixel onto the rule.
  const radius = surface === "search" ? 20 : surface === "homebrew" ? 16 : 12
  const r = radius - 0.5
  const arc = `a${r} ${r} 0 0 1`
  const path = `M${anchor} .5 H${width - radius} ${arc} ${r} ${r}
    V${height - radius} ${arc} -${r} ${r} H${radius} ${arc} -${r} -${r}
    V${radius} ${arc} ${r} -${r} Z`
  const edge = `#${id}-edge`
  const light = `url(#${id}-light)`
  return (
    <svg
      className={surface === "nav" ? `${styles.glow} ${styles.nav}` : styles.glow}
      aria-hidden="true"
      fill="none"
      color={`var(--menu-${tone})`}
    >
      <defs>
        <path id={`${id}-edge`} d={path} pathLength="100" />
        <radialGradient
          id={`${id}-light`}
          gradientUnits="userSpaceOnUse"
          cx={anchor}
          cy="0"
          r={surface === "actions" ? 106 : 165}
          gradientTransform="scale(1 .48)"
        >
          <stop stopColor="currentColor" />
          <stop offset=".38" stopColor="currentColor" stopOpacity=".82" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </radialGradient>
        <filter
          id={`${id}-soft`}
          filterUnits="userSpaceOnUse"
          x={anchor - 180}
          y="-15"
          width="360"
          height="110"
        >
          <feGaussianBlur stdDeviation="3.4" />
        </filter>
      </defs>
      <g className={styles.restingGlow} stroke={light}>
        <use href={edge} strokeWidth="5" opacity=".56" filter={`url(#${id}-soft)`} />
        <use href={edge} />
      </g>
      <g className={styles.lap} stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
        {/* Short, progressively brighter dashes form a tapered 12% trail. */}
        {Array.from({ length: 16 }, (_, i) => {
          const start = i * 0.75
          return (
            <use
              key={start}
              href={edge}
              strokeDasharray={`0 ${start} .76 ${99.24 - start}`}
              opacity={(i + 1) / 16}
            />
          )
        })}
      </g>
    </svg>
  )
}
