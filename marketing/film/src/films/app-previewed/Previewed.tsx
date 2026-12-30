import { useCurrentFrame, useVideoConfig } from "remotion"
import film from "../../../films/app-previewed/film.json"
import { C, paint, Text, Tick } from "../../kit"
import { approach, clamp, mix, settle } from "../../motion"
import { Stage } from "../../Stage"
import { Button, Card, Editor, Hand, Keys, Lines, pressed, Sheet } from "../app-saved/parts"
import type { Clip } from "../clip"
import { type Box, Panel } from "../panels"

/** SOURCES.md, beside this file, says where every word here comes from. */
const T = film.beats

const cuts = {
  wide: {
    wide: true,
    editor: { x: 56, y: 56, width: 528, height: 250, size: 16, step: 30, pad: 24 },
    keys: { x: 320, y: 346 },
    sheet: { x: 56, y: 22, width: 528, height: 356 },
    size: 15,
    step: 20,
    intro: [
      "This Mac uploads eligible source, tests, project instructions,",
      "configuration and the npm lock after edits. Check those files for",
      "credentials first.",
    ],
    label: ["Also request automatic private LangSmith previews"],
    grant: [
      "Previews require separate Mac approval and a grant from the Hub",
      "operator. The server builds and deploys approved edits with test",
      "access. Previews may incur charges.",
    ],
    manual: { x: 236, line: 2 },
    card: 114,
    status: { x: 16, y: 40, width: 608, height: 118 },
    preview: { x: 16, y: 174, width: 380, height: 186 },
    publish: { x: 412, y: 174, width: 212, height: 186 },
    block: { columns: 6, rows: 3, cell: 22 },
  },
  tall: {
    wide: false,
    editor: { x: 8, y: 84, width: 384, height: 294, size: 15.5, step: 32, pad: 14 },
    keys: { x: 200, y: 410 },
    sheet: { x: 8, y: 20, width: 384, height: 460 },
    size: 15,
    step: 21,
    intro: [
      "This Mac uploads eligible source, tests, project",
      "instructions, configuration and the npm lock",
      "after edits. Check those files for credentials",
      "first.",
    ],
    label: ["Also request automatic private", "LangSmith previews"],
    grant: [
      "Previews require separate Mac approval",
      "and a grant from the Hub operator. The",
      "server builds and deploys approved edits",
      "with test access. Previews may incur",
      "charges.",
    ],
    manual: { x: 58, line: 4 },
    card: 176,
    status: { x: 8, y: 22, width: 384, height: 132 },
    preview: { x: 8, y: 166, width: 384, height: 196 },
    publish: { x: 8, y: 374, width: 384, height: 104 },
    block: { columns: 6, rows: 3, cell: 22 },
  },
} as const
type Cut = (typeof cuts)["wide" | "tall"]
const MANUAL = "Publishing stays manual."

const cardTop = (cut: Cut) => 118 + cut.intro.length * cut.step + 2

/** Project sync's page for a new folder, with the previews' own switch. */
function Setup({ t, cut }: { t: number; cut: Cut }) {
  const { sheet, size, step } = cut
  const on = settle(t, T.check + 0.02, 0.04)
  const top = cardTop(cut)
  const inner = 46
  const label = top + 30
  const words = label + cut.label.length * step + 5
  const foot = sheet.height - 50
  const lit = settle(t, T.check + 0.9, 0.08)
  const manual = { x: inner + cut.manual.x, y: words + cut.manual.line * step }
  return (
    <Sheet box={sheet} title="Project sync">
      <Text x={20} y={72} size={17} weight={600}>
        Back up this project
      </Text>
      <Text x={20} y={95} size={14} mono>
        /Users/sam/agents/support-bot
      </Text>
      <Lines x={20} y={120} lines={cut.intro} size={size} step={step} fill={C.muted} />
      <Card x={20} y={top} width={sheet.width - 40} height={cut.card} />
      <rect
        x={33}
        y={label - 14}
        width={17}
        height={17}
        rx={4.5}
        fill={paint(on, C.page, C.ink)}
        stroke={paint(on, C.strong, C.ink)}
      />
      <Tick
        x={41.5}
        y={label - 5.5}
        size={12}
        p={clamp(on * 1.5 - 0.5)}
        stroke={C.page}
        width={2.4}
      />
      <Lines x={inner + 12} y={label} lines={cut.label} size={16} step={step} weight={600} />
      {t < T.check + 0.05 ? (
        <Lines
          x={34}
          y={words}
          lines={
            cut.wide
              ? ["Backup only. Saving a file will not create a deployment."]
              : ["Backup only. Saving a file will not create a", "deployment."]
          }
          size={size}
          step={step}
          fill={C.muted}
        />
      ) : (
        <g opacity={approach(t, T.check + 0.05, 0.05)}>
          <Lines x={34} y={words} lines={cut.grant} size={size} step={step} fill={C.muted} />
          <rect
            x={manual.x - 5}
            y={manual.y - 15}
            width={171 * lit}
            height={21}
            rx={6}
            fill={C.lime}
          />
          <Text x={manual.x} y={manual.y} size={size} fill={lit > 0.5 ? C.ink : C.muted}>
            {MANUAL}
          </Text>
        </g>
      )}
      <Button x={20} y={foot} width={36} tone="link">
        Back
      </Button>
      <Button x={sheet.width - 20 - 104 - 8 - 66} y={foot} width={66} tone="secondary">
        Done
      </Button>
      <Button
        x={sheet.width - 20 - 104}
        y={foot}
        width={104}
        tone="primary"
        press={pressed(t, T.start)}
      >
        Start sync…
      </Button>
    </Sheet>
  )
}

/** The states a preview goes through, as the hub reports them. */
const stateAt = (t: number) =>
  t < T.building ? "queued" : t < T.submitting ? "building" : t < T.ready ? "submitting" : "ready"

/** The project's row in Project sync. */
function Status({ t, cut }: { t: number; cut: Cut }) {
  const box: Box = cut.status
  const ready = settle(t, T.ready, 0.07)
  const first = "Saved · Generation 2 ·"
  const last = `Last preview · ${stateAt(t)}`
  const size = 17
  const second = cut.wide ? { x: 195, y: 70 } : { x: 18, y: 84 }
  return (
    <Panel box={box}>
      <rect x={4} y={4} width={box.width - 8} height={box.height - 8} rx={13} fill={C.surface} />
      <Text x={18} y={cut.wide ? 38 : 35} size={18} weight={600}>
        ~/agents/support-bot
      </Text>
      {cut.wide ? (
        <g>
          <Button x={box.width - 16 - 82 - 8 - 90} y={16} width={90} tone="outline">
            History…
          </Button>
          <Button x={box.width - 16 - 82} y={16} width={82} tone="outline">
            Pause…
          </Button>
        </g>
      ) : null}
      <rect
        x={second.x - 7}
        y={second.y - 18}
        width={166 * ready}
        height={25}
        rx={7}
        fill={C.lime}
      />
      <Text x={18} y={cut.wide ? 70 : 61} size={size} weight={600}>
        {first}
      </Text>
      <Text x={second.x} y={second.y} size={size} weight={600}>
        {last}
      </Text>
      <Text x={18} y={cut.wide ? 96 : 110} size={cut.size} fill={C.muted}>
        The Hub has this snapshot.
      </Text>
    </Panel>
  )
}

/** LangSmith's side: an empty place, filled as the server is built, then serving. */
function Preview({ t, cut }: { t: number; cut: Cut }) {
  const box: Box = cut.preview
  const { columns, rows, cell } = cut.block
  const gap = 4
  const width = columns * cell + (columns - 1) * gap
  const height = rows * cell + (rows - 1) * gap
  const ready = settle(t, T.ready + 0.05, 0.08)
  const place = {
    x: box.width - width - 44,
    y: (box.height - height - 28) / 2,
    w: width + 28,
    h: height + 28,
  }
  const state = stateAt(t)
  return (
    <Panel box={box}>
      <Text x={20} y={box.height / 2 - 18} size={20} weight={600}>
        LangSmith
      </Text>
      <Text x={20} y={box.height / 2 + 8} size={16} fill={C.muted}>
        Private preview
      </Text>
      <Text x={20} y={box.height / 2 + 32} size={16} fill={C.muted}>
        {state}
      </Text>
      <g transform={`translate(${place.x} ${place.y})`}>
        <rect
          width={place.w}
          height={place.h}
          rx={16}
          fill={paint(ready, C.surface, C.ink)}
          stroke={paint(ready, C.strong, C.ink)}
          strokeWidth={1.5}
          strokeDasharray={ready > 0.5 ? undefined : "6 6"}
        />
        {Array.from({ length: columns * rows }, (_, i) => {
          const column = i % columns
          const row = Math.floor(i / columns)
          const at =
            T.building + ((column * rows + row) / (columns * rows)) * (T.ready - T.building - 0.5)
          const built = settle(t, at, 0.06)
          return (
            <rect
              key={`${column}-${row}`}
              x={14 + column * (cell + gap) + (cell / 2) * (1 - built)}
              y={14 + row * (cell + gap) + (cell / 2) * (1 - built)}
              width={cell * built}
              height={cell * built}
              rx={6 * built}
              fill={paint(ready, C.ink, C.panelRule)}
            />
          )
        })}
        <g transform={`translate(${place.w / 2} ${place.h / 2})`}>
          <circle r={27 * ready} fill={C.lime} />
          <Tick x={0} y={0} size={28} p={clamp(ready * 2 - 1)} width={2.2} />
        </g>
      </g>
    </Panel>
  )
}

/** The step nothing here takes. It is a note of the film, and no control of the app. */
function Publishing({ cut }: { cut: Cut }) {
  const { x, y, width, height } = cut.publish
  const top = cut.wide ? height / 2 - 14 : height / 2 - 6
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect
        x={0.75}
        y={0.75}
        width={width - 1.5}
        height={height - 1.5}
        rx={16}
        fill="none"
        stroke={C.strong}
        strokeWidth={1.5}
        strokeDasharray="6 6"
      />
      <Text x={20} y={top + 4} size={20} weight={600}>
        Publishing
      </Text>
      <Text x={20} y={top + 30} size={16} fill={C.muted}>
        Stays manual
      </Text>
    </g>
  )
}

export function Previewed({ l }: { l: Clip }) {
  const t = useCurrentFrame() / useVideoConfig().fps
  const { width, height } = l.frame
  const cut: Cut = cuts[l.id]
  const { sheet } = cut
  const back = settle(t, T.back, 0.09)
  const edit = settle(t, T.edit, 0.09)
  const status = settle(t, T.status, 0.09)
  const parts = [
    <Status key="status" t={t} cut={cut} />,
    <Preview key="preview" t={t} cut={cut} />,
    <Publishing key="publishing" cut={cut} />,
  ]
  return (
    <Stage width={width} height={height}>
      {edit < 0.995 ? (
        <g opacity={1 - clamp(edit * 1.4)}>
          <Setup t={t} cut={cut} />
        </g>
      ) : null}
      {t >= T.edit && status < 0.995 ? (
        <g
          opacity={approach(edit, 0.1, 0.2) * (1 - clamp(status * 1.5))}
          transform={`translate(0 ${mix(edit, 30, 0)})`}
        >
          <Editor
            t={t}
            box={cut.editor}
            {...cut.editor}
            wrap={!cut.wide}
            typeAt={T.type}
            saveAt={T.save}
          />
        </g>
      ) : null}
      <Keys t={t} {...cut.keys} letter="S" at={T.save} />
      {t >= T.status && back < 0.995 ? (
        <g opacity={1 - clamp(back * 1.4)}>
          {parts.map((part, i) => {
            const p = settle(t, T.status + i * 0.12, 0.09)
            return (
              <g
                key={part.key}
                opacity={approach(p, 0.05, 0.2)}
                transform={`translate(0 ${mix(p, 20, 0)})`}
              >
                {part}
              </g>
            )
          })}
        </g>
      ) : null}
      {t >= T.back ? (
        <g opacity={back}>
          <Setup t={0} cut={cut} />
        </g>
      ) : null}
      <Hand
        t={t}
        stops={[
          [0, width * 0.8, height + 40],
          [0.3, sheet.x + 43, sheet.y + cardTop(cut) + 26],
          [T.start - 0.6, sheet.x + sheet.width - 50, sheet.y + sheet.height - 32],
        ]}
        presses={[T.check, T.start]}
        out={T.start + 0.25}
      />
    </Stage>
  )
}
