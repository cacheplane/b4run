import { C, FileGlyph, Lights, Stroke, Text } from "./kit"
import type { Layout } from "./layout"
import { approach, clamp, during, mix, settle } from "./motion"
import { T } from "./timing"

type Part = readonly [text: string, fill: string]
type Row = readonly Part[]
const k = (text: string): Part => [text, C.lime]
const v = (text: string): Part => [text, C.panelInk]
const p = (text: string): Part => [text, C.panelMuted]
const s = (text: string): Part => [text, C.string]
const d = (text: string): Part => [text, C.panelDim]

/** src/app/hello/tools/refundOrder.ts. It typechecks beside a `src/lib/billing.ts`. */
const TOOL: readonly Row[] = [
  [k("import"), p(" { "), v("billing"), p(" } "), k("from"), s(' "../../../lib/billing.js"')],
  [],
  [d("/** Refund an order through billing. */")],
  [k("export default async"), p(" ("), v("input"), p(": {")],
  [k("  readonly"), v(" orderId"), p(": "), k("number")],
  [p("}) => "), v("billing.refund"), p("("), v("input.orderId"), p(")")],
]
/** src/app/hello/index.ts, before and after the line this film adds. */
const HEAD: readonly Row[] = [
  [k("import"), p(" { "), v("agent"), p(" } "), k("from"), s(' "@b4run/sdk"')],
  [],
  [k("export default "), v("agent"), p("({")],
  [v("  model"), p(": "), s('"gpt-5.4-mini"'), p(",")],
  [v("  systemPrompt"), p(": "), s('"Help customers."'), p(",")],
]
const APPROVE: Row = [
  v("  tools"),
  p(": { "),
  v("approve"),
  p(": [{ "),
  v("tool"),
  p(": "),
  s('"refundOrder"'),
  p(", "),
  v("allowAlways"),
  p(": "),
  k("false"),
  p(" }] },"),
]
const CALL = { line: 5, from: 6, length: "billing.refund(input.orderId)".length }

const length = (line: Row) => line.reduce((sum, [text]) => sum + text.length, 0)

export const code = (l: Layout) => {
  const wide = l.id === "wide"
  const size = wide ? 12 : 14
  return {
    wide,
    size,
    char: size * 0.6,
    line: wide ? 26 : 30,
    top: wide ? 84 : 108,
    x: wide ? 236 : 24,
    /** Where the editor wraps a long line, as Zed does. */
    columns: wide ? 72 : 39,
    left: wide ? 192 : 0,
  }
}

/** A line as the rows it is wrapped in; a continued row hangs two further in. */
function wrap(line: Row, columns: number): readonly { readonly indent: number; readonly parts: Row }[] {
  const text = line.map(([part]) => part).join("")
  const hang = text.length - text.trimStart().length + 2
  const cuts = [0]
  let from = 0
  while (text.length - from + (from ? hang : 0) > columns) {
    from = text.lastIndexOf(" ", from + columns - (from ? hang : 0)) + 1
    cuts.push(from)
  }
  return cuts.map((start, i) => {
    let at = 0
    const parts = line.flatMap(([part, fill]): Row => {
      const cut = part.slice(Math.max(0, start - at), Math.max(0, (cuts[i + 1] ?? text.length) - at))
      at += part.length
      return cut ? [[cut, fill]] : []
    })
    return { indent: i ? hang : 0, parts }
  })
}

const cut = (parts: Row, count: number): Row => {
  let left = count
  return parts.flatMap(([text, fill]): Row => {
    const shown = text.slice(0, Math.max(0, left))
    left -= text.length
    return shown ? [[shown, fill]] : []
  })
}

/** The added line, which the snapshot is made from. */
export const editedLine = (l: Layout) => {
  const c = code(l)
  return {
    x: c.left + 8,
    y: c.top + HEAD.length * c.line,
    width: l.window.width - c.left - 16,
    height: wrap(APPROVE, c.columns).length * c.line,
  }
}

function Tree({ t }: { t: number }) {
  const open = settle(t, T.create, 0.05)
  const made = settle(t, T.create + 0.16, 0.05)
  const tool = t >= T.create + 0.2 && t < T.toIndex
  const rows = [
    ["b4.config.ts", 0],
    ["package.json", 0],
    ["src", 0, "folder"],
    ["app", 1, "folder"],
    ["hello", 2, "folder"],
    ["tools", 3, "folder"],
    ["greet.ts", 4],
    ["refundOrder.ts", 4],
    ["index.ts", 3],
    ["memory.ts", 3],
    ["plan.md", 3],
    ["lib", 1, "folder"],
  ] as const
  let y = 52
  return (
    <g>
      {rows.map(([name, depth, folder]) => {
        const shown = name === "refundOrder.ts" ? made : depth === 4 ? open : 1
        const top = y
        y += 28 * shown
        const x = 24 + depth * 10
        const active = name === (tool ? "refundOrder.ts" : "index.ts")
        const turn = name === "lib" ? 0 : name === "tools" ? open * 90 : 90
        return (
          <g key={name} opacity={approach(shown, 0.3, 0.15)}>
            {active ? <rect x={8} y={top} width={176} height={28} rx={6} fill={C.panelRule} /> : null}
            {name === "refundOrder.ts" ? (
              <rect
                x={8}
                y={top}
                width={176}
                height={28}
                rx={6}
                fill={C.lime}
                opacity={1 - settle(t, T.close, 0.15)}
              />
            ) : null}
            {folder ? (
              <Stroke
                transform={`translate(${x - 4} ${top + 14}) rotate(${turn})`}
                d="m-2-4 4 4-4 4"
                stroke={C.panelDim}
              />
            ) : (
              <FileGlyph
                x={x - 10}
                y={top + 14}
                kind="file"
                fill="none"
                stroke={name === "refundOrder.ts" && t < T.close ? C.ink : C.panelDim}
              />
            )}
            <Text
              x={x + 10}
              y={top + 19}
              size={14}
              weight={active ? 500 : 400}
              fill={
                name === "refundOrder.ts" && t < T.close + 0.1
                  ? C.ink
                  : active
                    ? C.panelInk
                    : C.panelMuted
              }
            >
              {name}
            </Text>
          </g>
        )
      })}
    </g>
  )
}

function Tab({ x, name, width, active, unsaved, shown = 1 }: {
  x: number
  name: string
  width: number
  active: boolean
  unsaved: number
  shown?: number
}) {
  if (shown < 0.02) return null
  const end = width - 18
  return (
    <g transform={`translate(${x} ${mix(shown, 44, 0)})`}>
      {active ? <rect width={width} height={44} fill={C.ink} /> : null}
      <path d={`M${width} 0V44`} stroke={C.panelRule} />
      <Text x={14} y={27} size={14} weight={500} fill={active ? C.panelInk : C.panelDim}>
        {name}
      </Text>
      <circle cx={end} cy={22} r={4 * unsaved} fill={C.lime} />
      <Stroke
        transform={`translate(${end} 22) scale(${1 - unsaved})`}
        d="m-3-3 6 6M3-3l-6 6"
        stroke={C.panelDim}
        width={1.2}
      />
    </g>
  )
}

export function Editor({ t, l }: { t: number; l: Layout }) {
  const { width, height } = l.window
  const c = code(l)
  const isTool = t >= T.create + 0.2 && t < T.toIndex
  const saved = (from: number) => during(t, from, T.save + 0.02, 0.035)
  const made = settle(t, T.create + 0.16, 0.05)
  const covered = settle(t, T.save + 0.04, 0.07)
  const edited = editedLine(l)

  // Every row of the open file: how much of it is typed, and how tall it stands.
  const added = settle(t, T.line, 0.05)
  let left = isTool
    ? Math.floor((t - T.tool) / T.toolKey) + 1
    : Math.floor((t - T.approve) / T.approveKey) + 1
  const file: readonly { readonly line: Row; readonly typed: number; readonly grown: number }[] = isTool
    ? TOOL.map((line) => {
        const typed = left
        left -= length(line) + 1
        return { line, typed, grown: 1 }
      })
    : [
        ...HEAD.map((line) => ({ line, typed: Number.POSITIVE_INFINITY, grown: 1 })),
        { line: APPROVE, typed: left, grown: added },
        { line: [p("})")], typed: Number.POSITIVE_INFINITY, grown: 1 },
      ]
  let y = c.top
  let caret: { x: number; y: number } | undefined
  let call: { x: number; y: number } | undefined
  const drawn = file.map(({ line, typed, grown }, number) => {
    const top = y
    let before = 0
    const rows = wrap(line, c.columns).map(({ indent, parts }) => {
      const row = { x: c.x + indent * c.char, y, parts: cut(parts, typed - before) }
      const size = length(parts)
      const writes = Number.isFinite(typed) && (isTool ? t >= T.tool : t >= T.line)
      const here = Math.max(0, typed - before)
      if (writes && here <= size && (here > 0 || before === 0) && typed >= 0 && !caret)
        caret = { x: row.x + here * c.char, y }
      if (isTool && number === CALL.line) call = { x: row.x + CALL.from * c.char, y }
      before += size
      y += c.line * grown
      return row
    })
    return { number, top, rows, exists: typed > 0 || !isTool, grown }
  })
  const finished = isTool
    ? t > T.tool + TOOL.reduce((sum, line) => sum + length(line) + 1, 0) * T.toolKey + 0.3
    : t > T.approve + length(APPROVE) * T.approveKey + 0.3
  const base = c.line / 2 + c.size * 0.35
  const pointed = isTool ? settle(t, T.point, 0.06) : 0
  const tabs = c.wide ? 192 : 82
  const first = c.wide ? 104 : 100
  return (
    <g>
      <rect width={width} height={height} fill={C.ink} />
      <rect width={width} height={44} fill={C.strip} />
      <Tab x={tabs} name="index.ts" width={first} active={!isTool} unsaved={saved(T.approve)} />
      <Tab
        x={tabs + first}
        name="refundOrder.ts"
        width={c.wide ? 144 : 140}
        active={isTool}
        unsaved={saved(T.tool)}
        shown={made}
      />
      <Lights x={24} y={22} />
      {c.wide ? (
        <>
          <path d={`M192 0V${height}`} stroke={C.panelRule} />
          <Tree t={t} />
        </>
      ) : null}
      <Text x={c.wide ? 208 : 24} y={c.wide ? 66 : 76} size={c.wide ? 12 : 14} fill={C.panelDim}>
        {isTool ? "src / app / hello / tools / refundOrder.ts" : "src / app / hello / index.ts"}
      </Text>
      {isTool ? null : (
        <rect
          x={edited.x}
          y={edited.y}
          width={edited.width}
          height={edited.height * added}
          rx={6}
          fill={C.strip}
        />
      )}
      {call && pointed > 0 ? (
        <rect
          x={call.x - 3}
          y={call.y + 4}
          width={(CALL.length * c.char + 6) * pointed}
          height={c.line - 8}
          rx={4}
          fill="#4b5620"
        />
      ) : null}
      {drawn.map(({ number, top, rows, exists, grown }) => (
        <g key={number} opacity={grown < 1 ? approach(grown, 0.3, 0.2) : 1}>
          {c.wide && exists ? (
            <Text x={220} y={top + base} size={11} mono anchor="end" fill={C.panelDim}>
              {!isTool && number > HEAD.length && added < 0.5 ? number : number + 1}
            </Text>
          ) : null}
          {rows.map((row, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: The rows of a line never move.
            <Line key={i} parts={row.parts} x={row.x} y={row.y + base} size={c.size} />
          ))}
        </g>
      ))}
      {caret && !finished ? (
        <rect x={caret.x} y={caret.y + 5} width={1.5} height={c.line - 10} fill={C.lime} />
      ) : null}
      {/* Saving sweeps the line lime; the sheet then lifts off as the snapshot. */}
      {covered > 0 && t < T.lift ? (
        <g>
          <clipPath id={`saved-${l.id}`}>
            <rect
              x={edited.x}
              y={edited.y}
              width={edited.width * covered}
              height={edited.height}
              rx={6}
            />
          </clipPath>
          <g clipPath={`url(#saved-${l.id})`}>
            <rect {...edited} rx={6} fill={C.lime} />
            {drawn[HEAD.length]?.rows.map((row, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: The rows of a line never move.
              <Line key={i} parts={row.parts} x={row.x} y={row.y + base} size={c.size} fill={C.ink} />
            ))}
          </g>
        </g>
      ) : null}
    </g>
  )
}

function Line({ parts, x, y, size, fill }: {
  parts: Row
  x: number
  y: number
  size: number
  fill?: string
}) {
  return (
    <Text x={x} y={y} size={size} mono>
      {parts.map(([text, color], i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: The parts of a line never move.
        <tspan key={i} fill={fill ?? color}>
          {text}
        </tspan>
      ))}
    </Text>
  )
}

const KEYS = [
  // Option, Command, S: Save All, in Zed and in VS Code.
  "M-5.500-4.500h3l4 9h4M1.500-4.500h4",
  "M-2.500-2.500h5v5h-5zM-2.500-2.500h-2a2 2 0 1 1 2-2zM2.500-2.500v-2a2 2 0 1 1 2 2zM2.500 2.500h2a2 2 0 1 1-2 2zM-2.500 2.500v2a2 2 0 1 1-2-2z",
  null,
] as const

/** Option, Command and S, going down together. */
export function SaveKeys({ t, l }: { t: number; l: Layout }) {
  const shown = during(t, T.keys, T.lift + 0.02, 0.06)
  if (shown < 0.01) return null
  const down = settle(t, T.save - 0.06, 0.02) - settle(t, T.save + 0.08, 0.05)
  const c = code(l)
  const x = c.left + (l.window.width - c.left) / 2
  const y = c.wide ? 298 : l.window.height - 52
  const ink = down > 0.5 ? C.ink : C.panelInk
  return (
    <g
      opacity={clamp(approach(shown, 0, 0.15))}
      transform={`translate(${x} ${mix(shown, y + 16, y)}) scale(${c.wide ? 0.72 : 1})`}
    >
      {KEYS.map((d, i) => (
        <g
          key={d ?? "s"}
          transform={`translate(${(i - 1) * 60} ${down * 3}) scale(${1 - 0.06 * down})`}
        >
          <rect x={-26} y={-26} width={52} height={52} rx={12} fill={down > 0.5 ? C.lime : C.panelRule} />
          {d ? (
            <Stroke transform="scale(1.5)" d={d} stroke={ink} width={1.2} />
          ) : (
            <Text x={0} y={7} size={20} weight={500} anchor="middle" fill={ink}>
              S
            </Text>
          )}
        </g>
      ))}
    </g>
  )
}
