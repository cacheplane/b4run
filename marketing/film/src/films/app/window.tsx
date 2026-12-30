import type { ReactNode } from "react"
import { C, Lights, Pointer, Text } from "../../kit"
import { mix, settle } from "../../motion"
import { APP, Glyph } from "./marks"

/**
 * The Agent Workspace window, drawn in the app's own points and placed on a film's grid.
 * Sizes and words are the app's (b4app Sources/WorkspaceUI): each part names its file.
 */

/** Where a window stands on the grid, and how large one of its points is there. */
export interface Place {
  readonly x: number
  readonly y: number
  readonly scale: number
}
/** The window's own size, in points. */
export interface Size {
  readonly width: number
  readonly height: number
}

/** TopRow.height, WindowColumns.leftDefault and the margins of LLA.Metrics. */
export const TOP = 52
export const SIDEBAR = 240
export const SIDE = 12
export const MARGIN = 24

export function AppWindow({
  id,
  place,
  size,
  children,
  over,
}: {
  id: string
  place: Place
  size: Size
  children: ReactNode
  /** Drawn over the window and not cut by it: a popover. */
  over?: ReactNode
}) {
  return (
    <g transform={`translate(${place.x} ${place.y}) scale(${place.scale})`}>
      <clipPath id={id}>
        <rect {...size} rx={16} />
      </clipPath>
      <g clipPath={`url(#${id})`}>
        <rect {...size} fill={C.page} />
        {children}
      </g>
      <rect {...size} rx={16} fill="none" stroke={C.edge} strokeWidth={1 / place.scale} />
      {over}
    </g>
  )
}

/** The traffic lights, centred in the top row (WindowChrome: they end at 79 pt). */
export const WindowLights = () => <Lights x={26} y={26} />

/**
 * The thread column's top row: ThreadTopRow in MacShell. The search says all of its prompt
 * where that fits and "Search" where it does not (CommandCenterButton).
 */
export function ThreadTopRow({
  x,
  width,
  sidebar = true,
}: {
  x: number
  width: number
  /** Whether the thread list shows; without it its toggle and the lights stand here. */
  sidebar?: boolean
}) {
  const side = sidebar ? 52 : 128
  const search = Math.min(672, Math.max(width - 2 * side, 112))
  // The keys go before the word does where a film draws the window narrower than the app allows.
  const keys = search > 160
  const left = x + (width - search) / 2
  const full = search > 420
  return (
    <g>
      {sidebar ? null : (
        <>
          <WindowLights />
          <Glyph x={102} y={26} name="sidebar" />
        </>
      )}
      <rect x={left} y={8} width={search} height={36} rx={18} fill={C.page} stroke={C.rule} />
      <Glyph x={left + 23} y={26} name="search" />
      <Text x={left + 39} y={31} size={15} fill={APP.placeholder}>
        {full ? "Search threads, environments, and commands" : "Search"}
      </Text>
      {(keys ? [0, 1] : []).map((i) => (
        <rect
          key={i}
          x={left + search - 58 + i * 23}
          y={17}
          width={i ? 19 : 21}
          height={18}
          rx={4.5}
          fill={C.surface}
          stroke={C.edge}
        />
      ))}
      {keys ? (
        <>
          <Glyph x={left + search - 47.5} y={26} name="keyCommand" width={1} />
          <Text
            x={left + search - 25.5}
            y={30.5}
            size={12}
            weight={500}
            fill={C.muted}
            anchor="middle"
          >
            K
          </Text>
        </>
      ) : null}
      <Glyph x={x + width - 20} y={26} name="panel" />
    </g>
  )
}

/** A stop on the pointer's way, in the window's points; `press` is when it clicks there. */
export interface Stop {
  readonly at: number
  readonly x: number
  readonly y: number
  readonly press?: number
}

/** 0 to 1 and back, about a click. */
export const pressed = (t: number, at: number | undefined) =>
  at === undefined ? 0 : settle(t, at - 0.05, 0.014) - settle(t, at + 0.03, 0.03)

/** The pointer, on the film's grid, following its stops. It comes in and goes out by fading. */
export function AppPointer({
  t,
  place,
  stops,
  from,
  to,
}: {
  t: number
  place: Place
  stops: readonly Stop[]
  from: number
  to: number
}) {
  const shown = settle(t, from, 0.08) - settle(t, to, 0.08)
  const first = stops[0]
  if (shown < 0.01 || !first) return null
  let { x, y } = first
  let press = pressed(t, first.press)
  stops.slice(1).forEach((stop, i) => {
    const before = stops[i] ?? first
    const p = settle(t, stop.at, 0.13)
    x += mix(p, 0, stop.x - before.x)
    y += mix(p, 0, stop.y - before.y)
    press += pressed(t, stop.press)
  })
  return (
    <g opacity={shown}>
      <Pointer x={place.x + x * place.scale} y={place.y + y * place.scale} press={press} />
    </g>
  )
}
