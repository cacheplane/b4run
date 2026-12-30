import { useCurrentFrame, useVideoConfig } from "remotion"
import film from "../../../films/app-saved/film.json"
import { C, FileGlyph, Folder, Lights, Stroke, Text } from "../../kit"
import { approach, clamp, mix, settle } from "../../motion"
import { Stage } from "../../Stage"
import type { Clip } from "../clip"
import { type Box, MONO, Panel } from "../panels"
import {
  ADDED,
  Between,
  Button,
  Card,
  Editor,
  Hand,
  Keys,
  Lines,
  PROMPT,
  pressed,
  Sheet,
} from "./parts"

/** SOURCES.md, beside this file, says where every word here comes from. */
const T = film.beats

const cuts = {
  wide: {
    wide: true,
    finder: { x: 84, y: 34, width: 472, height: 332, row: 38, size: 18 },
    editor: { x: 56, y: 56, width: 528, height: 250, size: 16, step: 30, pad: 24 },
    keys: { x: 320, y: 346 },
    sheet: { x: 56, y: 14, width: 528, height: 372 },
    size: 14.5,
    step: 19,
    intro: [
      "Back up trusted B4 projects from this Mac to your Hub. Sync continues",
      "when you close this window.",
    ],
    row: 98,
    revision: 86,
    restore: [
      "Choose a new folder outside synced projects. After Mac approval, only the",
      "saved source files are copied. Existing files stay untouched. Sync and",
      "deployment stay off.",
    ],
    unsynced: ["The copy is unsynced. No preview or deployment was requested."],
    compare: [
      { x: 16, y: 72, width: 298, height: 256 },
      { x: 326, y: 72, width: 298, height: 256 },
    ],
  },
  tall: {
    wide: false,
    finder: { x: 12, y: 62, width: 376, height: 376, row: 44, size: 20 },
    editor: { x: 8, y: 84, width: 384, height: 294, size: 15.5, step: 32, pad: 14 },
    keys: { x: 200, y: 410 },
    sheet: { x: 8, y: 12, width: 384, height: 476 },
    size: 15,
    step: 20,
    intro: [
      "Back up trusted B4 projects from this Mac to",
      "your Hub. Sync continues when you close this",
      "window.",
    ],
    row: 154,
    revision: 112,
    restore: [
      "Choose a new folder outside synced projects.",
      "After Mac approval, only the saved source files",
      "are copied. Existing files stay untouched. Sync",
      "and deployment stay off.",
    ],
    unsynced: ["The copy is unsynced. No preview or", "deployment was requested."],
    compare: [
      { x: 8, y: 14, width: 384, height: 230 },
      { x: 8, y: 256, width: 384, height: 230 },
    ],
  },
} as const
type Cut = (typeof cuts)["wide" | "tall"]

/** The project `create b4-app` writes, open down to its agent. */
const ROWS = [
  ["AGENTS.md", "Markdown", 0],
  ["b4.config.ts", "TypeScript", 0],
  ["package.json", "JSON", 0],
  ["src", "Folder", 0],
  ["app", "Folder", 1],
  ["hello", "Folder", 2],
  ["index.ts", "TypeScript", 3],
] as const
const rowY = ({ finder }: Cut, i: number) => 60 + i * finder.row

/** A plain Finder window: the app puts no marks of its own on files. */
function Finder({ t, cut }: { t: number; cut: Cut }) {
  const { finder } = cut
  const picked = settle(t, T.pick, 0.04)
  return (
    <Panel box={finder}>
      <Lights x={24} y={26} />
      <Text x={92} y={33} size={20} weight={600}>
        support-bot
      </Text>
      <path d={`M0 52H${finder.width}`} stroke={C.rule} />
      {ROWS.map(([name, kind, depth], i) => {
        const y = rowY(cut, i)
        const x = 44 + depth * 22
        const middle = y + finder.row / 2
        const chosen = name === "index.ts" ? picked : 0
        return (
          <g key={name}>
            <rect
              x={8}
              y={y + 1}
              width={finder.width - 16}
              height={finder.row - 2}
              rx={9}
              fill={C.lime}
              opacity={chosen}
            />
            {kind === "Folder" ? (
              <Stroke
                transform={`translate(${x - 16} ${middle}) rotate(90)`}
                d="m-2-4 4 4-4 4"
                stroke={C.muted}
              />
            ) : null}
            <g transform={`translate(${x} ${middle}) scale(1.5)`}>
              <FileGlyph
                x={0}
                y={0}
                kind={kind === "Folder" ? "folder" : "file"}
                stroke={chosen > 0.5 ? C.ink : C.strong}
              />
            </g>
            <Text x={x + 34} y={middle + finder.size * 0.35} size={finder.size} weight={500}>
              {name}
            </Text>
            <Text
              x={finder.width - 24}
              y={middle + 5.5}
              size={16}
              anchor="end"
              fill={chosen > 0.5 ? C.ink : C.muted}
            >
              {kind}
            </Text>
          </g>
        )
      })}
    </Panel>
  )
}

/** The foot's buttons, from the right: where each starts. */
const foot = ({ sheet }: Cut) => ({
  y: sheet.height - 50,
  primary: (width: number) => sheet.width - 20 - width,
  done: (primary: number) => sheet.width - 20 - (primary ? primary + 8 : 0) - 66,
})

const historyButton = (cut: Cut) => {
  const top = cut.wide ? 152 : 170
  return cut.wide
    ? { x: cut.sheet.width - 36 - 82 - 8 - 90, y: top + 12, width: 90 }
    : { x: 36, y: top + 108, width: 90 }
}

function ProjectSync({ t, cut }: { t: number; cut: Cut }) {
  const { sheet, size, step } = cut
  const width = sheet.width - 40
  const f = foot(cut)
  const top = cut.wide ? 152 : 170
  const history = historyButton(cut)
  const lit = settle(t, T.saved, 0.06)
  const state = t < T.saved ? "Waiting to sync" : "Saved"
  const generation = t < T.saved ? 12 : 13
  const message =
    t < T.sending
      ? "Waiting for a stable project."
      : t < T.saved
        ? "Sending the source snapshot."
        : "The Hub has this snapshot."
  const words = `${state} · Generation ${generation}`
  const status = top + (cut.wide ? 62 : 58)
  return (
    <Sheet box={sheet} title="Project sync">
      <Button x={sheet.width - 20 - 82} y={18} width={82} tone="outline">
        Refresh
      </Button>
      <Lines x={20} y={74} lines={cut.intro} size={size} step={step} fill={C.muted} />
      <Stroke transform={`translate(25 ${top - 23})`} d="m-2-4 4 4-4 4" stroke={C.muted} />
      <Text x={36} y={top - 18} size={size} weight={600}>
        Find a backup by project ID
      </Text>
      <Card x={20} y={top} width={width} height={cut.row + (cut.wide ? 14 : 0)} />
      <Text x={36} y={top + (cut.wide ? 33 : 30)} size={17} weight={600}>
        ~/agents/support-bot
      </Text>
      <Button {...history} tone="outline" press={pressed(t, T.history)}>
        History…
      </Button>
      <Button x={history.x + history.width + 8} y={history.y} width={82} tone="outline">
        Pause…
      </Button>
      <rect
        x={29}
        y={status - 17}
        width={(cut.wide ? 176 : 166) * lit}
        height={24}
        rx={7}
        fill={C.lime}
      />
      <Text x={36} y={status} size={cut.wide ? 16 : 15} weight={600}>
        {`${words} · Backup only`}
      </Text>
      <Text x={36} y={status + 24} size={size} fill={C.muted}>
        {message}
      </Text>
      <Button
        x={20}
        y={f.y}
        width={cut.wide ? 134 : 122}
        tone="outline"
        size={cut.wide ? 14.5 : 14}
      >
        Browse backups
      </Button>
      <Button x={f.done(cut.wide ? 136 : 130)} y={f.y} width={66} tone="secondary">
        Done
      </Button>
      <Button
        x={f.primary(cut.wide ? 136 : 130)}
        y={f.y}
        width={cut.wide ? 136 : 130}
        tone="primary"
      >
        Choose folder…
      </Button>
    </Sheet>
  )
}

const SNAPSHOTS = [
  { generation: 13, when: "Dec 29, 2026 at 3:41:08 PM" },
  { generation: 12, when: "Dec 29, 2026 at 2:16:52 PM" },
  { generation: 11, when: "Dec 28, 2026 at 5:03:27 PM" },
]

function Snapshot({
  cut,
  y,
  generation,
  when,
  press,
}: {
  cut: Cut
  y: number
  generation: number
  when: string
  /** The Restore… button, unless the snapshot is already chosen. */
  press?: number
}) {
  const { sheet, size, step } = cut
  const lines = cut.wide
    ? [`Saved ${when} · 14 files · 148 KB`]
    : [`Saved ${when} ·`, "14 files · 148 KB"]
  return (
    <g transform={`translate(20 ${y})`}>
      <Card x={0} y={0} width={sheet.width - 40} height={cut.revision} />
      <Text x={16} y={30} size={17} weight={600}>
        {`Generation ${generation}`}
      </Text>
      {press === undefined ? null : (
        <Button x={sheet.width - 40 - 12 - 88} y={9} width={88} tone="outline" press={press}>
          Restore…
        </Button>
      )}
      <Lines x={16} y={54} lines={lines} size={size} step={step} weight={600} />
      <Text x={16} y={54 + lines.length * step + 1} size={size} fill={C.muted}>
        Private preview · disabled
      </Text>
    </g>
  )
}

const listTop = 62
const snapshotY = (cut: Cut, i: number) => listTop + i * (cut.revision + 10)

function Foot({ cut, copy, t }: { cut: Cut; copy?: boolean; t: number }) {
  const f = foot(cut)
  return (
    <g>
      <rect x={1} y={f.y - 10} width={cut.sheet.width - 2} height={40} fill={C.page} />
      <Button x={20} y={f.y} width={36} tone="link">
        Back
      </Button>
      <Button x={f.done(copy ? 128 : 0)} y={f.y} width={66} tone="secondary">
        Done
      </Button>
      {copy ? (
        <Button x={f.primary(128)} y={f.y} width={128} tone="primary" press={pressed(t, T.copy)}>
          Restore copy…
        </Button>
      ) : null}
    </g>
  )
}

function History({ t, cut }: { t: number; cut: Cut }) {
  const { sheet } = cut
  return (
    <Sheet box={sheet} title="Snapshot history">
      <Button x={sheet.width - 20 - 82} y={18} width={82} tone="outline">
        Refresh
      </Button>
      <clipPath id="history">
        <rect y={56} width={sheet.width} height={foot(cut).y - 64} />
      </clipPath>
      <g clipPath="url(#history)">
        {SNAPSHOTS.map((snapshot, i) => {
          const p = settle(t, T.history + 0.05 + i * 0.09, 0.07)
          return (
            <g key={snapshot.generation} opacity={p} transform={`translate(0 ${mix(p, 14, 0)})`}>
              <Snapshot
                cut={cut}
                y={snapshotY(cut, i)}
                {...snapshot}
                press={i === 1 ? pressed(t, T.restore) : 0}
              />
            </g>
          )
        })}
      </g>
      <Foot cut={cut} t={t} />
    </Sheet>
  )
}

const formTop = (cut: Cut) => listTop + cut.revision + 23 + cut.restore.length * cut.step
const FIELD = 40

function Restore({ t, cut }: { t: number; cut: Cut }) {
  const { sheet, size, step } = cut
  const done = t >= T.restored
  const chosen = t >= T.choose + 0.12
  const width = sheet.width - 40
  const form = formTop(cut)
  const text = listTop + cut.revision + 23
  const value = cut.wide ? 136 : 120
  return (
    <Sheet box={sheet} title={done ? "Copy restored" : "Restore a copy"}>
      <Snapshot cut={cut} y={listTop} {...(SNAPSHOTS[1] ?? { generation: 12, when: "" })} />
      {done ? (
        <g>
          <Text x={20} y={text + 8} size={17} weight={600}>
            Restored 14 files to
          </Text>
          <rect
            x={13}
            y={text + 19}
            width={(32 * 14 * MONO + 14) * settle(t, T.restored + 0.05, 0.08)}
            height={27}
            rx={7}
            fill={C.lime}
          />
          <Text x={20} y={text + 37} size={14} mono>
            /Users/sam/Desktop/b4-restore-12
          </Text>
          <Lines x={20} y={text + 69} lines={cut.unsynced} size={size} step={step} fill={C.muted} />
        </g>
      ) : (
        <g>
          <Lines x={20} y={text} lines={cut.restore} size={size} step={step} fill={C.muted} />
          <rect
            x={20}
            y={form}
            width={width}
            height={FIELD * 2}
            rx={12}
            fill={C.surface}
            stroke={C.rule}
          />
          <path d={`M20 ${form + FIELD}h${width}`} stroke={C.rule} />
          <Text x={34} y={form + 25} size={size}>
            Save in
          </Text>
          <Text x={value} y={form + 25} size={size} fill={C.muted}>
            {chosen ? "/Users/sam/Desktop" : "Not selected"}
          </Text>
          <Button
            x={sheet.width - 30 - 86}
            y={form + 5}
            width={86}
            height={30}
            tone="outline"
            press={pressed(t, T.choose)}
          >
            {chosen ? "Change…" : "Choose…"}
          </Button>
          <Text x={34} y={form + FIELD + 25} size={size}>
            New folder
          </Text>
          <rect
            x={value - 6}
            y={form + FIELD + 5}
            width={sheet.width - 30 - value + 6}
            height={30}
            rx={8}
            fill={C.page}
            stroke={C.rule}
          />
          <Text x={value} y={form + FIELD + 25} size={size}>
            b4-restore-12
          </Text>
        </g>
      )}
      <Foot cut={cut} copy={!done} t={t} />
    </Sheet>
  )
}

/** The two folders side by side: the current one keeps its edit, and the copy is as it was saved. */
function Compare({ t, cut }: { t: number; cut: Cut }) {
  const items = [
    { name: "support-bot", place: "~/agents", note: "Generation 13", more: true },
    { name: "b4-restore-12", place: "~/Desktop", note: "Unsynced copy", more: false },
  ]
  return items.map(({ name, place, note, more }, i) => {
    const box: Box = cut.compare[i] ?? cut.compare[0]
    const p = settle(t, T.compare + i * 0.35, 0.09)
    const code = { x: 12, y: 84, width: box.width - 24, height: box.height - 96 }
    const x = code.x + 16
    const size = 15
    const y = code.y + 58
    const lit = settle(t, T.compare + 0.7, 0.07)
    return (
      <g key={name} opacity={approach(p, 0.05, 0.2)} transform={`translate(0 ${mix(p, 20, 0)})`}>
        <Panel box={box}>
          <Folder x={44} y={42} scale={0.52} selected={more ? 0 : 1} />
          <Text x={78} y={39} size={18} weight={600}>
            {name}
          </Text>
          <Text x={78} y={60} size={15} fill={C.muted}>
            {`${place} · ${note}`}
          </Text>
          <rect {...code} rx={10} fill={C.ink} />
          <Text x={x} y={code.y + 30} size={14} weight={500} fill={C.panelDim}>
            src/app/hello/index.ts
          </Text>
          <Text x={x} y={y} size={size} mono fill={C.panelInk}>
            systemPrompt:
          </Text>
          <Text x={x} y={y + 28} size={size} mono fill={C.string}>
            {`  "${PROMPT}${more ? "" : '",'}`}
          </Text>
          {more ? (
            <g>
              <rect
                x={x + 2 * size * MONO - 5}
                y={y + 40}
                width={(ADDED.length + 1) * size * MONO * lit + 6 * lit}
                height={25}
                rx={6}
                fill={C.lime}
              />
              <Text
                x={x + 2 * size * MONO}
                y={y + 57}
                size={size}
                mono
                fill={lit > 0.5 ? C.ink : C.string}
              >
                {`${ADDED.trimStart()}",`}
              </Text>
            </g>
          ) : null}
        </Panel>
      </g>
    )
  })
}

export function Saved({ l }: { l: Clip }) {
  const t = useCurrentFrame() / useVideoConfig().fps
  const { width, height } = l.frame
  const cut: Cut = cuts[l.id]
  const { sheet, finder } = cut
  const back = settle(t, T.back, 0.08)
  const grow = settle(t, T.edit, 0.09)
  const up = settle(t, T.sync, 0.09)
  const away = settle(t, T.compare - 0.1, 0.07)
  const f = foot(cut)
  const at = (x: number, y: number) => [sheet.x + x, sheet.y + y] as const
  const history = historyButton(cut)
  return (
    <Stage width={width} height={height}>
      {grow < 0.995 ? (
        <g opacity={1 - clamp(grow * 1.4)}>
          <Finder t={t} cut={cut} />
        </g>
      ) : null}
      {t >= T.edit && up < 0.995 ? (
        <g
          opacity={approach(grow, 0.1, 0.2) * (1 - clamp(up * 1.5))}
          transform={`translate(0 ${mix(grow, 30, 0)})`}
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
      {t >= T.sync && away < 0.995 ? (
        <g
          opacity={approach(up, 0.1, 0.2) * (1 - away)}
          transform={`translate(0 ${mix(up, 40, 0)})`}
        >
          <ProjectSync t={t} cut={cut} />
          <Between t={t} from={T.history + 0.1} to={99}>
            <History t={t} cut={cut} />
          </Between>
          <Between t={t} from={T.restore + 0.1} to={99}>
            <Restore t={t} cut={cut} />
          </Between>
        </g>
      ) : null}
      {t >= T.compare && back < 0.995 ? (
        <g opacity={1 - back}>
          <Compare t={t} cut={cut} />
        </g>
      ) : null}
      {t >= T.back ? (
        <g opacity={back}>
          <Finder t={0} cut={cut} />
        </g>
      ) : null}
      <Hand
        t={t}
        stops={[
          [0, finder.x + finder.width * 0.8, height + 40],
          [0.15, finder.x + 230, finder.y + rowY(cut, 6) + 24],
        ]}
        presses={[T.pick]}
        out={T.edit}
      />
      <Hand
        t={t}
        stops={[
          [0, width * 0.7, height + 40],
          [T.saved + 0.4, ...at(history.x + 62, history.y + 18)],
          [T.history + 0.75, ...at(sheet.width - 60, snapshotY(cut, 1) + 28)],
          [T.restore + 0.25, ...at(sheet.width - 60, formTop(cut) + 23)],
          [T.choose + 0.3, ...at(f.primary(128) + 84, f.y + 18)],
        ]}
        presses={[T.history, T.restore, T.choose, T.copy]}
        out={T.copy + 0.3}
      />
    </Stage>
  )
}
