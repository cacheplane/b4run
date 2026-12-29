import { C, FileGlyph, Lights, Stroke, Text } from "./kit"
import type { Layout } from "./layout"
import { approach, clamp, during, mix, settle } from "./motion"
import { T } from "./timing"

type Part = readonly [text: string, fill: string]
const k = (text: string): Part => [text, C.lime]
const v = (text: string): Part => [text, C.panelInk]
const p = (text: string): Part => [text, C.panelMuted]
const s = (text: string): Part => [text, C.string]

const OLD = "English"
const NEW = "French"
/** Where the edit sits in its line, in characters. */
const PROMPT = "Greet people in "

const HEAD: readonly (readonly Part[])[] = [
  [k("import"), p(" { "), v("agent"), p(" } "), k("from"), s(' "@b4run/sdk"')],
  [],
  [k("export default "), v("agent"), p("({")],
  [v("  model"), p(": "), s('"gpt-5.4-mini"'), p(",")],
]

export const code = (l: Layout) => {
  const wide = l.id === "wide"
  const size = wide ? 18 : 16
  const top = wide ? 116 : 124
  return {
    wide,
    size,
    char: size * 0.6,
    line: 36,
    top,
    x: wide ? 244 : 24,
    /** The line that changes: the phone's puts the value under its key. */
    edited: wide ? 4 : 5,
    indent: wide ? '  systemPrompt: "' : '    "',
  }
}

/** The changed line, which the snapshot is made from. */
export const editedLine = (l: Layout) => {
  const c = code(l)
  const left = c.wide ? 192 : 0
  return {
    x: left + 8,
    y: c.top + c.edited * c.line,
    width: l.window.width - left - 16,
    height: c.line,
  }
}

const typed = (t: number) => NEW.slice(0, Math.max(0, Math.floor((t - T.type) / T.key) + 1))

function Line({ parts, x, y, size, fill }: {
  parts: readonly Part[]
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

function Tree() {
  const rows = [
    ["b4.config.ts", 0],
    ["package.json", 0],
    ["src", 0, "folder"],
    ["app", 1, "folder"],
    ["hello", 2, "folder"],
    ["index.ts", 3],
    ["memory.ts", 3],
    ["plan.md", 3],
  ] as const
  return (
    <g>
      {rows.map(([name, depth, folder], i) => {
        const y = 60 + i * 32
        const x = 28 + depth * 16
        const active = name === "index.ts"
        return (
          <g key={name}>
            {active ? (
              <rect x={8} y={y} width={176} height={32} rx={8} fill={C.panelRule} />
            ) : null}
            {folder ? (
              <Stroke transform={`translate(${x - 4} ${y + 16})`} d="m-4-2 4 4 4-4" stroke={C.panelDim} />
            ) : (
              <FileGlyph x={x - 10} y={y + 16} kind="file" fill="none" stroke={C.panelDim} />
            )}
            <Text x={x + 12} y={y + 21} size={15} fill={active ? C.panelInk : C.panelMuted}>
              {name}
            </Text>
          </g>
        )
      })}
    </g>
  )
}

export function Editor({ t, l }: { t: number; l: Layout }) {
  const { width, height } = l.window
  const c = code(l)
  const left = c.wide ? 192 : 0
  const letters = typed(t)
  const started = t >= T.type
  const word = started ? letters : OLD
  const marked = started ? 0 : settle(t, T.mark, 0.04)
  const unsaved = during(t, T.type, T.save + 0.02, 0.035)
  const covered = settle(t, T.save + 0.04, 0.07)
  const lifted = t >= T.lift
  const row = editedLine(l)
  const wordX = c.x + (c.indent.length + PROMPT.length) * c.char
  const baseline = (index: number) => c.top + index * c.line + c.line / 2 + c.size * 0.34
  const editedParts: readonly Part[] = [
    ...(c.wide ? [v("  systemPrompt"), p(": ")] : [p("    ")]),
    s(`"${PROMPT}${word}"`),
    p(","),
  ]
  const lines = [...HEAD, ...(c.wide ? [] : [[v("  systemPrompt"), p(":")]])]
  // The caret holds still while it types and blinks while it waits.
  const waiting = started ? t - (T.type + NEW.length * T.key) : -1
  const caret = marked < 1 && !started ? 0 : waiting > 0.35 ? 0 : started ? 1 : 0
  const tab = { x: left, width: c.wide ? 148 : 164 }
  return (
    <g>
      <rect width={width} height={height} fill={C.ink} />
      <rect width={width} height={52} fill={C.strip} />
      <rect x={tab.x + (c.wide ? 0 : 84)} width={tab.width} height={52} fill={C.ink} />
      <Lights x={24} y={26} />
      {c.wide ? (
        <>
          <path d={`M192 0V${height}`} stroke={C.panelRule} />
          <Tree />
        </>
      ) : null}
      <g transform={`translate(${tab.x + (c.wide ? 0 : 84)} 0)`}>
        <Text x={24} y={32} size={17} weight={500} fill={C.panelInk}>
          index.ts
        </Text>
        <circle cx={116} cy={26} r={5 * unsaved} fill={C.lime} />
        <Stroke
          transform={`translate(116 26) scale(${1 - unsaved})`}
          d="m-4-4 8 8M4-4l-8 8"
          stroke={C.panelDim}
        />
      </g>
      <Text x={c.wide ? 208 : 24} y={c.wide ? 88 : 88} size={15} fill={C.panelDim}>
        src / app / hello / index.ts
      </Text>
      <rect
        x={row.x}
        y={row.y}
        width={row.width}
        height={row.height}
        rx={8}
        fill={C.strip}
      />
      {marked > 0 ? (
        <rect
          x={wordX - 1}
          y={row.y + 6}
          width={(OLD.length * c.char + 2) * marked}
          height={row.height - 12}
          rx={4}
          fill="#4b5620"
        />
      ) : null}
      {lines.map((parts, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: The file's lines never move.
        <Line key={i} parts={parts} x={c.x} y={baseline(i)} size={c.size} />
      ))}
      <Line parts={editedParts} x={c.x} y={baseline(c.edited)} size={c.size} />
      <Line parts={[p("})")]} x={c.x} y={baseline(c.edited + 1)} size={c.size} />
      {c.wide
        ? Array.from({ length: c.edited + 2 }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: Line numbers.
            <Text key={i} x={228} y={baseline(i)} size={15} mono anchor="end" fill={i === c.edited ? C.panelInk : C.panelDim}>
              {i + 1}
            </Text>
          ))
        : null}
      {caret ? (
        <rect
          x={wordX + word.length * c.char}
          y={row.y + 7}
          width={2}
          height={row.height - 14}
          fill={C.lime}
        />
      ) : null}
      {/* Saving sweeps the line lime; the sheet then lifts off as the snapshot. */}
      {covered > 0 && !lifted ? (
        <g>
          <clipPath id={`saved-${l.id}`}>
            <rect x={row.x} y={row.y} width={row.width * covered} height={row.height} rx={8} />
          </clipPath>
          <g clipPath={`url(#saved-${l.id})`}>
            <rect x={row.x} y={row.y} width={row.width} height={row.height} rx={8} fill={C.lime} />
            <Line parts={editedParts} x={c.x} y={baseline(c.edited)} size={c.size} fill={C.ink} />
          </g>
        </g>
      ) : null}
    </g>
  )
}

/** Command and S, going down together. */
export function SaveKeys({ t, l }: { t: number; l: Layout }) {
  const shown = during(t, T.keys, T.lift + 0.02, 0.06)
  if (shown < 0.01) return null
  const down = settle(t, T.save - 0.06, 0.02) - settle(t, T.save + 0.08, 0.05)
  const c = code(l)
  const left = c.wide ? 192 : 0
  const x = left + (l.window.width - left) / 2
  const y = l.window.height - (c.wide ? 56 : 64)
  return (
    <g opacity={clamp(approach(shown, 0, 0.15))} transform={`translate(${x} ${mix(shown, y + 16, y)})`}>
      {[-30, 30].map((dx) => (
        <g key={dx} transform={`translate(${dx} ${down * 3}) scale(${1 - 0.06 * down})`}>
          <rect
            x={-26}
            y={-26}
            width={52}
            height={52}
            rx={12}
            fill={down > 0.5 ? C.lime : C.panelRule}
          />
          {dx < 0 ? (
            <Stroke
              transform="scale(1.5)"
              d="M-2.500-2.500h5v5h-5zM-2.500-2.500h-2a2 2 0 1 1 2-2zM2.500-2.500v-2a2 2 0 1 1 2 2zM2.500 2.500h2a2 2 0 1 1-2 2zM-2.500 2.500v2a2 2 0 1 1-2-2z"
              stroke={down > 0.5 ? C.ink : C.panelInk}
              width={1.2}
            />
          ) : (
            <Text x={0} y={7} size={20} weight={500} anchor="middle" fill={down > 0.5 ? C.ink : C.panelInk}>
              S
            </Text>
          )}
        </g>
      ))}
    </g>
  )
}
