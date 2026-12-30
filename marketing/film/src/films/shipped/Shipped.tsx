import { useCurrentFrame, useVideoConfig } from "remotion"
import film from "../../../films/shipped/film.json"
import { C, FileGlyph, Text } from "../../kit"
import { approach, clamp, mix, settle } from "../../motion"
import { Stage } from "../../Stage"
import type { Clip } from "../clip"
import { Terminal } from "../tested/Terminal"

const T = film.beats

/** What the build printed. SOURCES.md says where everything here comes from. */
const PRINTED = [
  "Build complete: .b4/build",
  "  1 route(s) compiled",
  "  targets: node, langsmith",
  "  wrote .b4/build/workspace.json",
  "  wrote .b4/build/modules.mjs",
  "  wrote .b4/build/server.mjs",
  "  wrote Dockerfile",
  "  wrote .b4/build/support-bot.ts",
  "  wrote .b4/build/langgraph.json",
]
const OUTPUT = PRINTED.map((text, i) => ({
  text,
  at: T.built + i * 0.07,
  fill: i ? C.panelMuted : C.panelInk,
  ...(i ? {} : { mark: T.built + 0.7 }),
}))

/** The page's list: BUILD_FILES in apps/web/app/components/framework/file-lists.ts. */
const TARGETS = [
  { name: "Node", files: ["Dockerfile", ".b4/build/server.mjs", ".b4/build/modules.mjs"] },
  { name: "LangSmith", files: [".b4/build/langgraph.json", ".b4/build/support-bot.ts"] },
]

const cuts = {
  // `alone` is the terminal before the files come; `beside`, once they do.
  wide: {
    size: 14.5,
    step: 25,
    height: 336,
    alone: { x: 130, y: 32, width: 380 },
    beside: { x: 16, y: 32, width: 312 },
    files: { x: 344, y: 32, width: 280, row: 41, size: 17 },
  },
  tall: {
    size: 16.5,
    step: 27,
    height: 348,
    alone: { x: 16, y: 76, width: 368 },
    beside: { x: 16, y: -190, width: 368 },
    files: { x: 16, y: 174, width: 368, row: 37, size: 20 },
  },
} as const

function Files({ t, id }: { t: number; id: Clip["id"] }) {
  const { x, y, width, row, size } = cuts[id].files
  let top = y
  let n = 0
  return TARGETS.map(({ name, files }) => {
    const first = T.files + n * T.fileGap
    const enter = settle(t, first - 0.3, 0.09)
    const at = top
    const height = 48 + files.length * row + 8
    top += height + 16
    const done = settle(t, first + files.length * T.fileGap, 0.06)
    return (
      <g
        key={name}
        opacity={approach(enter, 0.05, 0.2)}
        transform={`translate(${x} ${at + mix(enter, 24, 0)})`}
      >
        <rect width={width} height={height} rx={16} fill={C.page} stroke={C.edge} />
        <circle cx={26} cy={26} r={mix(done, 5, 7)} fill={done > 0.5 ? C.lime : C.raised} />
        <Text x={44} y={32} size={size + 1} weight={600}>
          {name}
        </Text>
        <path d={`M0 50H${width}`} stroke={C.rule} />
        {files.map((path) => {
          const from = T.files + n++ * T.fileGap
          const p = settle(t, from, 0.07)
          const fresh = p * (1 - settle(t, from + 0.7, 0.16))
          const cy = 52 + files.indexOf(path) * row + row / 2
          return (
            <g key={path} opacity={p} transform={`translate(${mix(p, -6, 0)} 0)`}>
              <rect
                x={8}
                y={cy - row / 2 + 2}
                width={width - 16}
                height={row - 4}
                rx={9}
                fill={C.lime}
                opacity={fresh}
              />
              <g transform={`translate(18 ${cy}) scale(1.25)`}>
                <FileGlyph x={0} y={0} kind="file" stroke={fresh > 0.5 ? C.ink : C.strong} />
              </g>
              <Text x={44} y={cy + size * 0.35} size={size} weight={500}>
                {path}
              </Text>
            </g>
          )
        })}
      </g>
    )
  })
}

export function Shipped({ l }: { l: Clip }) {
  const t = useCurrentFrame() / useVideoConfig().fps
  const { width, height } = l.frame
  const { alone, beside, size, step, height: tall } = cuts[l.id]
  const back = settle(t, T.back, 0.09)
  const aside = settle(t, T.files - 0.6, 0.13) * (1 - back)
  // The terminal empties as it comes back, ready to type again.
  const clear = clamp((back - 0.4) * 2)
  const box = {
    x: mix(aside, alone.x, beside.x),
    y: mix(aside, alone.y, beside.y),
    width: mix(aside, alone.width, beside.width),
  }
  const terminal = (time: number) => (
    <Terminal
      t={time}
      width={box.width}
      height={tall}
      size={size}
      step={step}
      title="support-bot"
      command="npx b4 build"
      typeAt={T.type}
      runAt={T.run}
      lines={OUTPUT}
    />
  )
  return (
    <Stage width={width} height={height}>
      <g transform={`translate(${box.x} ${box.y})`}>
        {terminal(clear < 1 ? t : 0)}
        {clear > 0 && clear < 1 ? <g opacity={clear}>{terminal(0)}</g> : null}
      </g>
      {t > T.files - 0.4 && back < 0.995 ? (
        <g opacity={1 - clamp(back * 1.8)}>
          <Files t={t} id={l.id} />
        </g>
      ) : null}
    </Stage>
  )
}
