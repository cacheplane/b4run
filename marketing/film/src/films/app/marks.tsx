import { C } from "../../kit"

/**
 * Agent Workspace's own marks, redrawn from its geometry: ThreadMark, MarkFigure, StepMark and
 * StepGlyph (b4app Sources/WorkspaceUI/Theme). Each is drawn in the app's 12 pt box, centred on
 * `x`, `y`. The line glyphs under them are this film's own drawings of what the app shows there.
 */

/** Colours of the app that the site's kit does not have (LLATheme.swift). */
export const APP = {
  subtle: "#6f6f73",
  ghost: "#b8b8bc",
  /** edgeAsksLine: the edge of a card that waits. */
  asks: "#1746cf",
  placeholder: "#8a8a8e",
} as const

/** One turn of the working mark, in seconds. Make a film's length a multiple of it. */
export const ORBIT = 1.4

export type State = "approve" | "working" | "finished" | "quiet"

export function StateMark({
  x,
  y,
  state,
  spin,
  size = 12,
}: {
  x: number
  y: number
  state: State
  /** Seconds, for the working mark's turn. */
  spin: number
  size?: number
}) {
  if (state === "quiet") return null
  const scale = ((size / 12) * 9) / 10.5
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`} fill="none" strokeLinecap="round">
      {state === "approve" ? (
        <>
          <circle r={5.25} fill={C.ink} />
          <path d="M-1.25-1.400v2.800M1.25-1.400v2.800" stroke={C.page} strokeWidth={1.2} />
        </>
      ) : null}
      {state === "finished" ? (
        <>
          <circle r={4.67} stroke={C.ink} strokeWidth={1.17} />
          <path
            d="M-2.150 .150-.650 1.650 2.200-1.500"
            stroke={C.ink}
            strokeWidth={1.2}
            strokeLinejoin="round"
          />
        </>
      ) : null}
      {state === "working" ? (
        <>
          <circle r={4.52} stroke={C.ink} strokeOpacity={0.22} strokeWidth={1.46} />
          <path
            transform={`rotate(${(spin / ORBIT) * 360})`}
            d="M0-4.520A4.520 4.520 0 0 1 4.520 0"
            stroke={C.lime}
            strokeWidth={1.46}
          />
        </>
      ) : null}
    </g>
  )
}

/** A done step's tick: StepMarkDrawing.check. */
export function StepTick({ x, y, stroke = C.muted }: { x: number; y: number; stroke?: string }) {
  return <Line x={x} y={y} d="M-3.100 .300-1 2.400 3.100-2.200" stroke={stroke} width={1.1} />
}

const GLYPHS = {
  sidebar:
    "M-6-5.500H6a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H-6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM-3.200-5.500v11",
  panel:
    "M-6-5.500H6a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H-6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM3.200-5.500v11",
  plus: "M-5 0H5M0-5V5",
  lines: "M-6-3.500H6M-4.200 0H4.200M-2.400 3.500H2.400",
  search: "M4.500-1a5 5 0 1 1-10 0 5 5 0 0 1 10 0zM3.100 2.600 6.500 6",
  forward: "M-1.750-3.500 1.750 0-1.750 3.500",
  down: "M-3.500-1.750 0 1.750 3.500-1.750",
  shield:
    "M0-6 4.800-4.200v3.700C4.800 2.700 2.800 4.800 0 6-2.800 4.800-4.800 2.700-4.800-.500v-3.700z",
  /** StepGlyph.command. */
  command: "M-3.600-2.500-.700 0-3.600 2.500M.600 2.900H3.800",
  up: "M0 5.500v-11M-4.500-1 0-5.500 4.500-1",
  dots: "M-5 0h.010M0 0h.010M5 0h.010",
  keyCommand:
    "M-1.500-1.500h3v3h-3zM-1.500-1.500h-1.200a1.200 1.200 0 1 1 1.200-1.200zM1.500-1.500v-1.200a1.200 1.200 0 1 1 1.200 1.200zM1.500 1.500h1.200a1.200 1.200 0 1 1-1.200 1.200zM-1.500 1.500v1.200a1.200 1.200 0 1 1-1.200-1.200z",
} as const

export function Glyph({
  x,
  y,
  name,
  stroke = C.muted,
  width = 1.3,
  scale = 1,
}: {
  x: number
  y: number
  name: keyof typeof GLYPHS
  stroke?: string
  width?: number
  scale?: number
}) {
  return <Line x={x} y={y} d={GLYPHS[name]} stroke={stroke} width={width} scale={scale} />
}

function Line({
  x,
  y,
  d,
  stroke,
  width,
  scale = 1,
}: {
  x: number
  y: number
  d: string
  stroke: string
  width: number
  scale?: number
}) {
  return (
    <path
      transform={`translate(${x} ${y}) scale(${scale})`}
      d={d}
      fill="none"
      stroke={stroke}
      strokeWidth={width}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  )
}
