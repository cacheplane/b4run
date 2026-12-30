import { useCurrentFrame, useVideoConfig } from "remotion"
import film from "../../../films/tested/film.json"
import { C, FileGlyph, Text } from "../../kit"
import { mix, settle } from "../../motion"
import { Stage } from "../../Stage"
import type { Clip } from "../clip"
import { type Line, Terminal } from "./Terminal"

const T = film.beats

/** Lines 6 to 19 of the page's test fixture. SOURCES.md says where everything here comes from. */
const CODE = `const h = await createAgentHarness({
  appRoot,
  route: "/support-bot#agent",
})
afterAll(() => h.close())

it("asks before it refunds", async () => {
  const input = "Refund order 1042"
  const args = { orderId: 1042 }
  const turn = script().user(input)
  const fixtures = turn.callsTool("refundOrder", args)
  const run = await h.run({ input, fixtures })
  expect(run.interrupts).toMatchObject([{ kind: "tool" }])
}, 60_000)`.split("\n")
/** The saved model reply, and what the run must do with it. */
const SCRIPT = [9, 10]
const EXPECT = [12]

const OUTPUT: readonly Line[] = [
  { text: "", at: 0 },
  { text: " RUN  v4.1.12", at: T.run + 0.25 },
  { text: "", at: 0 },
  { text: " ✓ test/agent.test.ts (1 test) 349ms", at: T.pass, fill: C.panelInk },
  { text: "   ✓ asks before it refunds  347ms", at: T.pass, fill: C.panelInk, mark: T.pass + 0.35 },
  { text: "", at: 0 },
  { text: " Test Files  1 passed (1)", at: T.summary },
  { text: "      Tests  1 passed (1)", at: T.summary },
  { text: "   Start at  15:40:06", at: T.summary },
  { text: "   Duration  3.13s", at: T.summary },
]

const cuts = {
  wide: {
    x: 24,
    y: 16,
    width: 592,
    height: 368,
    size: 14.5,
    line: 21,
    columns: 66,
    terminal: { x: 104, y: 30, width: 432, height: 340, size: 16, step: 23.5 },
  },
  tall: {
    x: 16,
    y: 16,
    width: 368,
    height: 468,
    size: 15,
    line: 22,
    columns: 38,
    terminal: { x: 16, y: 76, width: 368, height: 348, size: 15.5, step: 25 },
  },
} as const

const KEYWORDS = /^(?:const|await|async|import|export|default)$/
/** Strings, keywords and the rest, in the colours of the home film's editor. */
const tokens = (text: string) =>
  text.split(/("[^"]*"|\b[A-Za-z_]\w*\b)/).map((part) => ({
    part,
    fill: part.startsWith('"')
      ? C.string
      : KEYWORDS.test(part)
        ? C.lime
        : /^\w/.test(part)
          ? C.panelInk
          : C.panelMuted,
  }))

/** Rows an editor wraps a line in; a continued row hangs two further in. */
function wrap(text: string, columns: number): readonly string[] {
  if (text.length <= columns) return [text]
  const hang = " ".repeat(text.length - text.trimStart().length + 2)
  // At a space or before a dot, whichever comes later.
  const dot = text.lastIndexOf(".", columns)
  const cut = text.lastIndexOf(" ", columns)
  if (dot > cut) return [text.slice(0, dot), ...wrap(hang + text.slice(dot), columns)]
  return [text.slice(0, cut), ...wrap(hang + text.slice(cut + 1), columns)]
}

function Code({ t, id }: { t: number; id: Clip["id"] }) {
  const { width, height, size, line, columns } = cuts[id]
  const script = settle(t, T.script, 0.1)
  const expected = settle(t, T.expect, 0.1)
  let row = 0
  return (
    <g>
      <rect width={width} height={height} rx={16} fill={C.ink} />
      <g transform="translate(20 25)">
        <FileGlyph x={0} y={0} kind="file" fill={C.ink} stroke={C.panelDim} />
      </g>
      <Text x={44} y={30} size={15} weight={500} fill={C.panelInk}>
        test/agent.test.ts
      </Text>
      <path d={`M0 48H${width}`} stroke={C.panelRule} />
      {CODE.map((text, i) => {
        const rows = wrap(text, columns)
        const top = 58 + row * line
        row += rows.length
        const lit = SCRIPT.includes(i) ? script * (1 - expected) : EXPECT.includes(i) ? expected : 0
        return (
          <g key={text || i}>
            <rect
              x={8}
              y={top}
              width={(width - 16) * (lit > 0 ? 1 : 0)}
              height={rows.length * line}
              fill={C.lime}
              opacity={lit}
            />
            {rows.map((part, n) => (
              <text
                key={part}
                x={16}
                y={top + n * line + line * 0.71}
                fontFamily="Mono"
                fontSize={size}
                style={{ fontVariantLigatures: "none" }}
                xmlSpace="preserve"
              >
                {tokens(part).map((token, k) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: a row's words never move.
                  <tspan key={k} fill={lit > 0.5 ? C.ink : token.fill}>
                    {token.part}
                  </tspan>
                ))}
              </text>
            ))}
          </g>
        )
      })}
    </g>
  )
}

export function Tested({ l }: { l: Clip }) {
  const t = useCurrentFrame() / useVideoConfig().fps
  const { width, height } = l.frame
  const { terminal, ...editor } = cuts[l.id]
  const back = settle(t, T.back, 0.09)
  const over = settle(t, T.terminal, 0.12) * (1 - back)
  return (
    <Stage width={width} height={height}>
      <g
        opacity={mix(over, 1, 0)}
        transform={`translate(${width / 2} ${height / 2}) scale(${mix(over, 1, 0.95)}) translate(${editor.x - width / 2} ${editor.y - height / 2})`}
      >
        <Code t={t < T.back ? t : 0} id={l.id} />
      </g>
      {over > 0.002 ? (
        <g transform={`translate(${terminal.x} ${mix(over, height + 20, terminal.y)})`}>
          <Terminal
            t={t}
            {...terminal}
            title="support-bot"
            command="npx vitest run"
            typeAt={T.type}
            runAt={T.run}
            lines={OUTPUT}
          />
        </g>
      ) : null}
    </Stage>
  )
}
