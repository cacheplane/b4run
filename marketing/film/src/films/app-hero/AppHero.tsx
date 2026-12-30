import { useCurrentFrame, useVideoConfig } from "remotion"
import film from "../../../films/app-hero/film.json"
import { Stage } from "../../Stage"
import { type Ask, allowOnce, LIST, type Moment, type Thread } from "../app/sidebar"
import { Loop, OPEN, READ, Workspace } from "../app/Workspace"
import type { Place } from "../app/window"
import type { Clip } from "../clip"

const T = film.beats

const ask: Ask = { words: "Apply pending migrations", command: ["npm run migrate"] }
const codex: Thread = { id: "tests", title: "Flaky test triage", state: "working" }
const claude: Thread = { id: "migration", title: "Run the migration", state: "working" }
const b4: Thread = { id: "retention", title: "Hub retention question", state: "working" }

const moments: readonly Moment[] = [
  { at: 0, threads: [codex, claude, b4, OPEN, READ] },
  { at: T.asks, threads: [{ ...claude, state: "approve", ask }, codex, b4, OPEN, READ] },
  { at: T.goes, threads: [claude, codex, b4, OPEN, READ] },
  { at: T.done, threads: [{ ...claude, state: "finished" }, codex, b4, OPEN, READ] },
]
const working = { state: "working", body: ["Working"] } as const
const peeks = [
  {
    at: T.codex,
    rowY: LIST,
    peek: {
      ...working,
      status: "Working for 4 min",
      title: codex.title,
      footer: "support-bot · Codex",
    },
  },
  {
    at: T.claude,
    rowY: LIST + 31,
    peek: {
      ...working,
      status: "Working for 2 min",
      title: claude.title,
      footer: "support-bot · Claude Code",
    },
  },
  {
    at: T.b4,
    rowY: LIST + 62,
    peek: { ...working, status: "Working for 1 min", title: b4.title, footer: "B4 support agent" },
  },
]
const button = allowOnce(ask)
const stops = [
  { at: 0, x: 206, y: LIST + 22 },
  { at: T.claude - 0.25, x: 206, y: LIST + 53 },
  { at: T.b4 - 0.25, x: 206, y: LIST + 84 },
  { at: T.close + 0.1, x: 292, y: LIST + 130 },
  { at: T.press - 0.75, x: button.x + 8, y: LIST + button.y + 2, press: T.press },
]
const cuts: Record<Clip["id"], { place: Place; pan?: readonly (readonly [number, number])[] }> = {
  wide: { place: { x: 16, y: 16, scale: 1.1 } },
  tall: {
    place: { x: 16, y: 16, scale: 1.13 },
    pan: [
      [0, 0],
      [T.codex - 0.35, -208],
      [T.close, 0],
    ],
  },
}

export function AppHero({ l }: { l: Clip }) {
  const t = useCurrentFrame() / useVideoConfig().fps
  const scene = (id: string, at: number) => (
    <Workspace
      id={id}
      t={at}
      spin={t}
      {...cuts[l.id]}
      moments={moments}
      press={T.press}
      peeks={peeks}
      close={T.close}
      stops={stops}
      pointer={{ from: T.pointer, to: T.goes + 0.5 }}
    />
  )
  return (
    <Stage {...l.frame}>
      {scene("window", t)}
      <Loop id="loop" t={t} back={T.back} first={scene("first", 0)} />
    </Stage>
  )
}
