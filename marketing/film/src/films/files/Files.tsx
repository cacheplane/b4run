import { useCurrentFrame, useVideoConfig } from "remotion"
import film from "../../../films/files/film.json"
import { C, FileGlyph, Lights, paint, Stroke, Text } from "../../kit"
import { approach, clamp, mix, settle } from "../../motion"
import { Stage } from "../../Stage"
import type { Clip } from "../clip"
import { type Box, DarkBar, Enter, MONO, Panel } from "../panels"

/** SOURCES.md, beside this file, says where every word here comes from. */
const T = film.beats

const ROWS = [
  { name: "index.ts", kind: "TypeScript", depth: 0 },
  { name: "memory.ts", kind: "TypeScript", depth: 0 },
  { name: "tools", kind: "Folder", depth: 0 },
  { name: "refundOrder.ts", kind: "TypeScript", depth: 1 },
] as const

type Part = readonly [text: string, fill: string]
type Row = readonly Part[]
const k = (text: string): Part => [text, C.lime]
const v = (text: string): Part => [text, C.panelInk]
const p = (text: string): Part => [text, C.panelMuted]

/** What each part of the tool's file becomes: from a row and column, to a row and column. */
interface Carried {
  readonly at: number
  readonly text: string
  /** Null: the file's name, in the window's bar. */
  readonly from: readonly [row: number, column: number] | null
  readonly to: readonly [row: number, column: number]
}
interface Cut {
  readonly finder: Box
  readonly editor: Box
  readonly card: Box
  readonly size: number
  readonly line: number
  readonly pad: number
  readonly code: readonly Row[]
  /** The definition. An ellipsis stands for the keys left out. */
  readonly json: readonly { readonly text: string; readonly at: number }[]
  readonly carried: readonly Carried[]
}

const COMMENT = "Refund an order through billing."
const cuts: Record<Clip["id"], Cut> = {
  wide: {
    finder: { x: 72, y: 38, width: 496, height: 324 },
    editor: { x: 16, y: 14, width: 608, height: 168 },
    card: { x: 16, y: 196, width: 608, height: 190 },
    size: 15,
    line: 27,
    pad: 16,
    code: [
      [p(`/** ${COMMENT} */`)],
      [k("export default async "), p("("), v("input"), p(": { "), k("readonly "), v("orderId"), p(": "), k("number"), p(" }) => {")],
      [k("  return "), v("billing.refund"), p("("), v("input.orderId"), p(")")],
      [p("}")],
    ],
    json: [
      { text: '"name": "refundOrder",', at: T.name },
      { text: `"description": "${COMMENT}",`, at: T.comment },
      { text: '"parameters": { … "properties": {', at: T.type },
      { text: '  "orderId": { "type": "number" }', at: T.type },
      { text: "} … }", at: T.type },
    ],
    carried: [
      { at: T.name, text: "refundOrder", from: null, to: [0, 9] },
      { at: T.comment, text: COMMENT, from: [0, 4], to: [1, 16] },
      { at: T.type, text: "orderId: number", from: [1, 40], to: [3, 2] },
    ],
  },
  tall: {
    finder: { x: 8, y: 74, width: 384, height: 352 },
    editor: { x: 8, y: 8, width: 384, height: 214 },
    card: { x: 8, y: 232, width: 384, height: 260 },
    size: 15.5,
    line: 32,
    pad: 10,
    code: [
      [p(`/** ${COMMENT} */`)],
      [k("export default async "), p("("), v("input"), p(": { "), k("readonly")],
      [v("  orderId"), p(": "), k("number"), p(" }) => {")],
      [k("  return "), v("billing.refund"), p("("), v("input.orderId"), p(")")],
      [p("}")],
    ],
    json: [
      { text: '"name": "refundOrder",', at: T.name },
      { text: '"description":', at: T.comment },
      { text: `  "${COMMENT}",`, at: T.comment },
      { text: '"parameters": { … "properties": {', at: T.type },
      { text: '  "orderId": { "type": "number" }', at: T.type },
      { text: "} … }", at: T.type },
    ],
    carried: [
      { at: T.name, text: "refundOrder", from: null, to: [0, 9] },
      { at: T.comment, text: COMMENT, from: [0, 4], to: [2, 3] },
      { at: T.type, text: "orderId: number", from: [2, 2], to: [4, 2] },
    ],
  },
}

const BAR = 52
const ROW = 50
const rowBox = ({ finder }: Cut, i: number): Box => ({
  x: finder.x + 8,
  y: finder.y + BAR + 10 + i * ROW,
  width: finder.width - 16,
  height: ROW - 4,
})

function Finder({ t, cut }: { t: number; cut: Cut }) {
  const { finder } = cut
  const past = t >= T.back
  const open = past ? 0 : settle(t, T.tools, 0.07)
  const picked = past ? 0 : settle(t, T.pick, 0.05)
  const route = past ? 0 : settle(t, T.route, 0.08)
  const foot = finder.height - 52
  return (
    <Panel box={finder}>
      <Lights x={24} y={26} />
      <Text x={92} y={33} size={20} weight={600}>
        support-bot
      </Text>
      <path d={`M0 ${BAR}H${finder.width}`} stroke={C.rule} />
      {ROWS.map(({ name, kind, depth }, i) => {
        const box = rowBox(cut, i)
        const y = box.y - finder.y
        const x = 48 + depth * 26
        return (
          <g key={name} opacity={approach(depth ? open : 1, 0.3, 0.15)}>
            {depth ? (
              <rect x={8} y={y} width={box.width} height={box.height} rx={10} fill={C.lime} opacity={picked} />
            ) : null}
            {name === "tools" ? (
              <Stroke
                transform={`translate(${x - 18} ${y + 23}) rotate(${open * 90})`}
                d="m-2-4 4 4-4 4"
                stroke={C.muted}
              />
            ) : null}
            <g transform={`translate(${x} ${y + 23}) scale(1.7)`}>
              <FileGlyph
                x={0}
                y={0}
                kind={name === "tools" ? "folder" : "file"}
                stroke={depth && picked > 0.5 ? C.ink : C.strong}
              />
            </g>
            <Text x={x + 38} y={y + 30} size={21} weight={500}>
              {name}
            </Text>
            <Text x={finder.width - 24} y={y + 29} size={17} anchor="end" fill={depth && picked > 0.5 ? C.ink : C.muted}>
              {kind}
            </Text>
          </g>
        )
      })}
      {/* The folder's place in the app, and the route that place gives it. */}
      <path d={`M0 ${foot}H${finder.width}`} stroke={C.rule} />
      <Text x={20} y={foot + 33} size={17} fill={C.muted}>
        src/app/support-bot
      </Text>
      <g transform={`translate(${finder.width - 20} ${foot + 26}) scale(${mix(route, 0.9, 1)})`} opacity={route}>
        <rect x={-124} y={-17} width={124} height={34} rx={17} fill={C.lime} />
        <Text x={-62} y={6} size={18} weight={600} anchor="middle">
          /support-bot
        </Text>
      </g>
    </Panel>
  )
}

/** Where a character of the code or of the definition stands on the grid. */
const HEAD = 42
const place = ({ x, y }: Box, { pad, size, line }: Cut, row: number, column: number) => ({
  x: x + pad + column * size * MONO,
  y: y + HEAD + 26 + row * line,
})

function Editor({ t, cut }: { t: number; cut: Cut }) {
  const { editor, size } = cut
  const grow = settle(t, T.edit, 0.1)
  const from = rowBox(cut, 3)
  return (
    <g>
      <clipPath id="editor">
        <rect
          x={mix(grow, from.x, editor.x)}
          y={mix(grow, from.y, editor.y)}
          width={mix(grow, from.width, editor.width)}
          height={mix(grow, from.height, editor.height)}
          rx={mix(grow, 10, 16)}
        />
      </clipPath>
      <g clipPath="url(#editor)">
        <rect width={640} height={500} fill={paint(approach(grow, 0, 0.12), C.lime, C.ink)} />
        <g opacity={approach(grow, 0.3, 0.1)}>
          <g transform={`translate(${editor.x} ${editor.y})`}>
            <DarkBar width={editor.width} title="refundOrder.ts" />
          </g>
          {cut.code.map((parts, row) => {
            const { x, y } = place(editor, cut, row, 0)
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: The rows of the file never move.
              <Text key={row} x={x} y={y} size={size} mono>
                {parts.map(([text, fill]) => (
                  <tspan key={text} fill={fill}>
                    {text}
                  </tspan>
                ))}
              </Text>
            )
          })}
        </g>
      </g>
    </g>
  )
}

/** How long a part takes to come down into the definition. */
const FALL = 0.55

function DefinitionText({ t, cut }: { t: number; cut: Cut }) {
  const { card, size } = cut
  return (
    <Enter t={t} at={T.card}>
      <g transform={`translate(${card.x} ${card.y})`}>
        <Text x={cut.pad + 4} y={28} size={18} weight={600}>
          What the model sees
        </Text>
        <path d={`M0 ${HEAD}H${card.width}`} stroke={C.rule} />
      </g>
      {cut.json.map(({ text, at }, row) => {
        const { x, y } = place(card, cut, row, 0)
        return (
          <Text key={text} x={x} y={y} size={size} mono opacity={approach(t, at + FALL + 0.05, 0.05)}>
            {text}
          </Text>
        )
      })}
    </Enter>
  )
}

/** A part of the file, marked where it stands and then carried down. */
function Part({ t, cut, part }: { t: number; cut: Cut; part: Carried }) {
  const { size, editor, card } = cut
  const shown = approach(t, part.at - 0.35, 0.05)
  if (shown < 0.01) return null
  const bar = { x: editor.x + editor.width / 2 - 52, y: editor.y + 27 }
  const from = part.from ? place(editor, cut, ...part.from) : bar
  const to = place(card, cut, ...part.to)
  const fall = settle(t, part.at + 0.1, 0.13)
  const width = part.text.length * size * MONO + 8
  const x = mix(fall, from.x, to.x)
  const y = mix(fall, from.y, to.y)
  // At rest the words of the definition take over; the lime stays behind them.
  const landed = approach(t, part.at + FALL + 0.05, 0.06)
  const settled = part.text === "orderId: number" ? 31 * size * MONO + 8 : width
  return (
    <g opacity={shown}>
      <rect
        x={x - 4}
        y={y - size * 1.15}
        width={mix(landed, width, settled)}
        height={size * 1.6}
        rx={5}
        fill={C.lime}
      />
      <Text x={x} y={y} size={size} mono opacity={1 - clamp(landed * 1.6)}>
        {part.text}
      </Text>
    </g>
  )
}

export function Files({ l }: { l: Clip }) {
  const t = useCurrentFrame() / useVideoConfig().fps
  const { width, height } = l.frame
  const cut = cuts[l.id]
  const back = settle(t, T.back, 0.1)
  const covered = settle(t, T.edit, 0.1)
  const finder = t < T.back ? 1 - covered : back
  return (
    <Stage width={width} height={height}>
      {finder > 0.005 ? (
        <g opacity={finder}>
          <Finder t={t} cut={cut} />
        </g>
      ) : null}
      {t >= T.edit && back < 0.995 ? (
        <g opacity={1 - clamp(back * 1.6)} transform={`translate(0 ${back * 40})`}>
          <Editor t={t} cut={cut} />
          <Enter t={t} at={T.card}>
            <Panel box={cut.card} />
          </Enter>
          {/* Over the words while it falls, and behind them once it lands. */}
          {cut.carried.map((part) =>
            t >= part.at + FALL ? <Part key={part.text} t={t} cut={cut} part={part} /> : null,
          )}
          <DefinitionText t={t} cut={cut} />
          {cut.carried.map((part) =>
            t < part.at + FALL ? <Part key={part.text} t={t} cut={cut} part={part} /> : null,
          )}
        </g>
      ) : null}
    </Stage>
  )
}
