import type { ReactNode } from "react"
import { C, Lights, Text, Tick } from "../kit"
import { approach, mix, settle } from "../motion"

/** Pieces shared by the framework clips. */

export interface Box {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** A width of the mono face, for one unit of its size. */
export const MONO = 0.6

/** Comes up into place at a moment. */
export function Enter({ t, at, children }: { t: number; at: number; children: ReactNode }) {
  const p = settle(t, at, 0.09)
  return p < 0.01 ? null : (
    <g opacity={approach(p, 0.05, 0.2)} transform={`translate(0 ${mix(p, 20, 0)})`}>
      {children}
    </g>
  )
}

export function Panel({ box, ink, children }: { box: Box; ink?: boolean; children?: ReactNode }) {
  return (
    <g transform={`translate(${box.x} ${box.y})`}>
      <rect
        width={box.width}
        height={box.height}
        rx={16}
        fill={ink ? C.ink : C.page}
        stroke={ink ? "none" : C.edge}
      />
      {children}
    </g>
  )
}

/** The bar of a dark window, with its title. */
export function DarkBar({ width, title }: { width: number; title: string }) {
  return (
    <g>
      <Lights x={22} y={21} />
      <Text x={width / 2} y={27} size={16} weight={500} anchor="middle" fill={C.panelMuted}>
        {title}
      </Text>
      <path d={`M0 42H${width}`} stroke={C.panelRule} />
    </g>
  )
}

/** Lime, with a check: finished. */
export function Done({ x, y, p }: { x: number; y: number; p: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <circle r={10 * p} fill={C.lime} />
      <Tick x={0} y={0} size={14} p={Math.max(0, p * 2 - 1)} width={2.2} />
    </g>
  )
}

/** Turning while something runs. */
export function Busy({ x, y, t, p }: { x: number; y: number; t: number; p: number }) {
  if (p < 0.01) return null
  return (
    <g transform={`translate(${x} ${y})`} opacity={p}>
      <circle r={9} fill="none" stroke={C.panelRule} strokeWidth={3} />
      <path
        transform={`rotate(${t * 300})`}
        d="M0-9A9 9 0 0 1 9 0"
        fill="none"
        stroke={C.lime}
        strokeWidth={3}
        strokeLinecap="round"
      />
    </g>
  )
}
