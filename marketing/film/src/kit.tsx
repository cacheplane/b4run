import type { ReactNode, SVGProps } from "react"
import { interpolateColors } from "remotion"

/** b4.run's own values: apps/web/app/styles/tokens.css and the Shiki theme. */
export const C = {
  page: "#ffffff",
  surface: "#f7f7f8",
  raised: "#ececee",
  rule: "#e8e8e8",
  edge: "#dcdcde",
  strong: "#8a8a8e",
  ink: "#0d0d0d",
  muted: "#5d5d5d",
  lime: "#b4ce37",
  strip: "#161617",
  panelRule: "#262628",
  panelInk: "#ececec",
  panelMuted: "#b8b8bc",
  panelDim: "#9c9c9c",
  string: "#e5cb9b",
  /** --app-accent: the edge of a card that waits for you. */
  asks: "#002fa7",
  close: "#ff5f57",
  minimize: "#febc2e",
  zoom: "#28c840",
} as const

export const paint = (p: number, from: string, to: string) =>
  interpolateColors(p, [0, 1], [from, to])

/** `y` is the baseline. */
export function Text({
  x,
  y,
  size = 16,
  weight = 400,
  fill = C.ink,
  mono,
  anchor,
  opacity,
  children,
}: {
  x: number
  y: number
  size?: number
  weight?: number
  fill?: string
  mono?: boolean
  anchor?: "middle" | "end"
  opacity?: number
  children: ReactNode
}) {
  return (
    <text
      x={x}
      y={y}
      fontSize={size}
      fontWeight={weight}
      fill={fill}
      fontFamily={mono ? "Mono" : "Hanken"}
      letterSpacing={mono ? 0 : size >= 20 ? size * -0.02 : 0}
      textAnchor={anchor}
      opacity={opacity}
      xmlSpace="preserve"
    >
      {children}
    </text>
  )
}

export function Lights({ x, y }: { x: number; y: number }) {
  return (
    <g>
      {[C.close, C.minimize, C.zoom].map((fill, i) => (
        <circle key={fill} cx={x + i * 20} cy={y} r={6} fill={fill} />
      ))}
    </g>
  )
}

export function Pill({
  x,
  y,
  width,
  tone = "raised",
  size = 14,
  children,
}: {
  x: number
  y: number
  width: number
  tone?: "raised" | "outline" | "ink"
  size?: number
  children: ReactNode
}) {
  const height = 32
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={width}
        height={height}
        rx={height / 2}
        fill={tone === "ink" ? C.ink : tone === "outline" ? C.page : C.raised}
        stroke={tone === "outline" ? C.edge : "none"}
      />
      <Text
        x={x + width / 2}
        y={y + 21}
        size={size}
        weight={500}
        anchor="middle"
        fill={tone === "ink" ? C.page : C.ink}
      >
        {children}
      </Text>
    </g>
  )
}

export function Stroke({ width = 1.5, ...props }: SVGProps<SVGPathElement> & { width?: number }) {
  return (
    <path
      fill="none"
      stroke={C.ink}
      strokeWidth={width}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    />
  )
}

/** A tick drawn from its short end; `p` is how much of it shows. */
export function Tick({ x, y, size, p, stroke = C.ink, width = 2 }: {
  x: number
  y: number
  size: number
  p: number
  stroke?: string
  width?: number
}) {
  if (p <= 0) return null
  return (
    <path
      transform={`translate(${x} ${y}) scale(${size / 16})`}
      d="M-5.5 .5 -1.8 4.2 5.5-4"
      fill="none"
      stroke={stroke}
      strokeWidth={width}
      strokeLinecap="round"
      strokeLinejoin="round"
      pathLength={1}
      strokeDasharray="1 1"
      strokeDashoffset={1 - p}
    />
  )
}

/** A plain folder: a back with a tab, and a front. */
export function Folder({ x, y, scale = 1, selected = 0 }: {
  x: number
  y: number
  scale?: number
  selected?: number
}) {
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      <path
        d="M-44-28a8 8 0 0 1 8-8h20a8 8 0 0 1 6 2.700l5 5.600a8 8 0 0 0 6 2.700h35a8 8 0 0 1 8 8v45h-88z"
        fill={paint(selected, "#c6c6ca", "#93a92b")}
      />
      <rect x={-44} y={-16} width={88} height={52} rx={8} fill={paint(selected, C.edge, C.lime)} />
    </g>
  )
}

export function FileGlyph({ x, y, kind, fill = C.page, stroke = C.strong }: {
  x: number
  y: number
  kind: "file" | "folder"
  fill?: string
  stroke?: string
}) {
  return kind === "folder" ? (
    <path
      transform={`translate(${x} ${y})`}
      d="M0-5a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H2a2 2 0 0 1-2-2z"
      fill={stroke}
    />
  ) : (
    <path
      transform={`translate(${x + 2} ${y})`}
      d="M0-6.500a1.500 1.500 0 0 1 1.500-1.500H8l4 4v10.500A1.500 1.500 0 0 1 10.500 8h-9A1.500 1.500 0 0 1 0 6.500zM8-8v4h4"
      fill={fill}
      stroke={stroke}
      strokeWidth={1.25}
      strokeLinejoin="round"
    />
  )
}

/**
 * Whether an item is synced, on the corner of its icon: two turning arrows on ink,
 * then a check on lime. `done` goes from one to the other.
 */
export function SyncBadge({ x, y, r, turn = 0, done = 1 }: {
  x: number
  y: number
  r: number
  turn?: number
  done?: number
}) {
  const pop = 1 + 0.2 * Math.sin(Math.PI * Math.min(1, done))
  return (
    <g transform={`translate(${x} ${y}) scale(${(r / 10) * pop})`}>
      <circle r={11.5} fill={C.page} />
      {done < 0.99 ? (
        <>
          <circle r={10} fill={C.ink} />
          <Stroke
            transform={`rotate(${turn})`}
            d="M-5.200-1.200A5.300 5.300 0 0 1 4.200-3.200M4.600-6V-2.800H1.400M5.200 1.200A5.300 5.300 0 0 1-4.200 3.200M-4.600 6V2.800H-1.400"
            stroke={C.lime}
            width={2}
          />
        </>
      ) : null}
      <circle r={10 * done} fill={C.lime} />
      <Tick x={0} y={0} size={15} p={Math.max(0, done * 2 - 1)} width={2.200} />
    </g>
  )
}

export function Pointer({ x, y, press }: { x: number; y: number; press: number }) {
  return (
    <path
      transform={`translate(${x} ${y}) scale(${1.25 * (1 - 0.14 * press)})`}
      d="M0 0V19.500L4.600 15.200 7.900 22.600 11.200 21.100 8 13.900H14.300Z"
      fill={C.ink}
      stroke={C.page}
      strokeWidth={1.6}
      strokeLinejoin="round"
      paintOrder="stroke"
    />
  )
}
