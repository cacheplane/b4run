import type { ReactNode } from "react"
import { C, Pointer, Stroke, Text } from "../../kit"
import { approach, clamp, during, follow, mix, settle } from "../../motion"
import { type Box, DarkBar, MONO, Panel } from "../panels"

/** Pieces shared by `app-organized`, `app-saved` and `app-previewed`. */

/** The app's `accent`: what a link button is written in. */
export const ACCENT = "#002fa7"

/** 1 while a press at `at` holds. */
export const pressed = (t: number, at: number) =>
  settle(t, at - 0.05, 0.014) - settle(t, at + 0.03, 0.03)

type Stop = readonly [at: number, x: number, y: number]

/** The pointer: comes in from the first stop, moves on at each time, presses, and leaves. */
export function Hand({
  t,
  stops,
  presses,
  out,
}: {
  t: number
  stops: readonly Stop[]
  presses: readonly number[]
  out: number
}) {
  const first = stops[1]?.[0] ?? 0
  const shown = approach(t, first, 0.04) * (1 - settle(t, out, 0.08))
  if (shown < 0.01) return null
  return (
    <g opacity={shown}>
      <Pointer
        x={follow(
          t,
          stops.map(([at, x]) => [at, x] as const),
          0.12,
        )}
        y={follow(
          t,
          stops.map(([at, , y]) => [at, y] as const),
          0.12,
        )}
        press={clamp(presses.reduce((sum, at) => sum + pressed(t, at), 0))}
      />
    </g>
  )
}

export type Tone = "primary" | "secondary" | "outline" | "link"

/** The app's pill button (LLAButtonStyle). `x` is its left edge. */
export function Button({
  x,
  y,
  width,
  tone,
  press = 0,
  height = 32,
  size = 14.5,
  children,
}: {
  x: number
  y: number
  width: number
  tone: Tone
  press?: number
  height?: number
  size?: number
  children: string
}) {
  return (
    <g
      transform={`translate(${x + width / 2} ${y + height / 2}) scale(${1 - 0.05 * press})`}
      opacity={1 - 0.2 * press}
    >
      {tone === "link" ? null : (
        <rect
          x={-width / 2}
          y={-height / 2}
          width={width}
          height={height}
          rx={height / 2}
          fill={tone === "primary" ? C.ink : tone === "outline" ? C.page : C.surface}
          stroke={tone === "outline" ? C.edge : "none"}
        />
      )}
      <Text
        x={0}
        y={size * 0.35}
        size={size}
        weight={600}
        anchor="middle"
        fill={tone === "primary" ? C.page : tone === "link" ? ACCENT : C.ink}
      >
        {children}
      </Text>
    </g>
  )
}

export function Lines({
  x,
  y,
  lines,
  size,
  step,
  weight,
  fill,
  mono,
  opacity,
}: {
  x: number
  y: number
  lines: readonly string[]
  size: number
  step: number
  weight?: number
  fill?: string
  mono?: boolean
  opacity?: number
}) {
  return lines.map((line, i) => (
    <Text
      key={line}
      x={x}
      y={y + i * step}
      size={size}
      {...(weight ? { weight } : {})}
      {...(fill ? { fill } : {})}
      {...(mono ? { mono } : {})}
      {...(opacity === undefined ? {} : { opacity })}
    >
      {line}
    </Text>
  ))
}

/** One of the app's sheets, with its title and its foot. */
export function Sheet({ box, title, children }: { box: Box; title: string; children?: ReactNode }) {
  return (
    <Panel box={box}>
      <Text x={20} y={41} size={22} weight={600}>
        {title}
      </Text>
      {children}
    </Panel>
  )
}

/** The app's card (LLACard, on `surface`). */
export function Card({ x, y, width, height }: Box) {
  return <rect x={x} y={y} width={width} height={height} rx={14} fill={C.surface} stroke={C.rule} />
}

/** One of several states, shown between two times. */
export function Between({
  t,
  from,
  to,
  children,
}: {
  t: number
  from: number
  to: number
  children: ReactNode
}) {
  const p = clamp(during(t, from, to, 0.025))
  return p < 0.01 ? null : <g opacity={p}>{children}</g>
}

const COMMAND =
  "M-2.500-2.500h5v5h-5zM-2.500-2.500h-2a2 2 0 1 1 2-2zM2.500-2.500v-2a2 2 0 1 1 2 2zM2.500 2.500h2a2 2 0 1 1-2 2zM-2.500 2.500v2a2 2 0 1 1-2-2z"

/** Command and a letter, going down together at `at`. */
export function Keys({
  t,
  x,
  y,
  letter,
  at,
}: {
  t: number
  x: number
  y: number
  letter: string
  at: number
}) {
  const shown = clamp(during(t, at - 0.45, at + 0.3, 0.05))
  if (shown < 0.01) return null
  const down = settle(t, at - 0.06, 0.02) - settle(t, at + 0.08, 0.05)
  const ink = down > 0.5 ? C.ink : C.panelInk
  return (
    <g opacity={approach(shown, 0, 0.15)} transform={`translate(${x} ${mix(shown, y + 14, y)})`}>
      {["command", letter].map((key, i) => (
        <g
          key={key}
          transform={`translate(${(i - 0.5) * 54} ${down * 3}) scale(${1 - 0.06 * down})`}
        >
          <rect
            x={-23}
            y={-23}
            width={46}
            height={46}
            rx={11}
            fill={down > 0.5 ? C.lime : C.panelRule}
          />
          {key === "command" ? (
            <Stroke transform="scale(1.4)" d={COMMAND} stroke={ink} width={1.2} />
          ) : (
            <Text x={0} y={6.5} size={19} weight={500} anchor="middle" fill={ink}>
              {letter}
            </Text>
          )}
        </g>
      ))}
    </g>
  )
}

type Part = readonly [text: string, fill: string]
const v = (text: string): Part => [text, C.panelInk]
const p = (text: string): Part => [text, C.panelMuted]
const k = (text: string): Part => [text, C.lime]
const s = (text: string): Part => [text, C.string]

const HEAD: readonly (readonly Part[])[] = [
  [k("import"), p(" { "), v("agent"), p(" } "), k("from"), s(' "@b4run/sdk"')],
  [],
  [k("export default "), v("agent"), p("({")],
  [v("  model"), p(": "), s('"gpt-5.4-mini"'), p(",")],
]
export const PROMPT = "Help customers."
/** What the film types into the prompt. */
export const ADDED = " Keep it short."

/**
 * An editor with the agent's file open. The prompt gets a second sentence, and a save
 * sweeps the line lime. `wrap`: the sentence goes on the next line, where it does not fit.
 */
export function Editor({
  t,
  box,
  size,
  step,
  pad,
  wrap,
  typeAt,
  saveAt,
}: {
  t: number
  box: Box
  size: number
  step: number
  pad: number
  wrap: boolean
  typeAt: number
  saveAt: number
}) {
  const typed = ADDED.slice(0, Math.max(0, Math.floor((t - typeAt) / 0.045)))
  const char = size * MONO
  const top = 42 + 30
  const more = wrap ? settle(t, typeAt, 0.05) : 0
  const line = top + HEAD.length * step
  const sweep = settle(t, saveAt + 0.04, 0.07)
  const unsaved = during(t, typeAt, saveAt, 0.035)
  const start = '  systemPrompt: "'
  const rows =
    wrap && typed
      ? [`${start}${PROMPT}`, `    ${typed.trimStart()}",`]
      : [`${start}${PROMPT}${typed}",`]
  const last = rows.at(-1) ?? ""
  const caret = { x: pad + (last.length - 2) * char, y: line + (rows.length - 1) * step }
  const edited = (fill?: string) =>
    rows.map((row, i) => {
      const quoted = i ? 0 : start.length - 1
      return (
        <Text key={i ? "more" : "prompt"} x={pad} y={line + i * step} size={size} mono>
          {i ? null : <tspan fill={fill ?? C.panelInk}>{"  systemPrompt"}</tspan>}
          {i ? null : <tspan fill={fill ?? C.panelMuted}>{": "}</tspan>}
          <tspan fill={fill ?? C.string}>
            {row.slice(quoted, row.endsWith(",") ? -1 : undefined)}
          </tspan>
          {row.endsWith(",") ? <tspan fill={fill ?? C.panelMuted}>,</tspan> : null}
        </Text>
      )
    })
  const swept = {
    x: 6,
    y: line - step * 0.68,
    width: box.width - 12,
    height: step * rows.length,
    rx: 6,
  }
  return (
    <Panel box={box} ink>
      <DarkBar width={box.width} title="index.ts" />
      <circle cx={box.width / 2 + 42} cy={21.5} r={4 * clamp(unsaved)} fill={C.lime} />
      {HEAD.map((parts, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: The rows of the file never move.
        <Text key={i} x={pad} y={top + i * step} size={size} mono>
          {parts.map(([text, fill]) => (
            <tspan key={text} fill={fill}>
              {text}
            </tspan>
          ))}
        </Text>
      ))}
      {edited()}
      <Text x={pad} y={line + (1 + more) * step} size={size} mono fill={C.panelMuted}>
        {"})"}
      </Text>
      {t >= typeAt - 0.3 && t < saveAt ? (
        <rect x={caret.x} y={caret.y - size} width={1.5} height={size * 1.3} fill={C.lime} />
      ) : null}
      {sweep > 0.005 ? (
        <g>
          <clipPath id="swept">
            <rect {...swept} width={swept.width * sweep} />
          </clipPath>
          <g clipPath="url(#swept)">
            <rect {...swept} fill={C.lime} />
            {edited(C.ink)}
          </g>
        </g>
      ) : null}
    </Panel>
  )
}
