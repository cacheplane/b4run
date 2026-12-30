import { useCurrentFrame, useVideoConfig } from "remotion"
import film from "../../../films/app-attended/film.json"
import { Stage } from "../../Stage"
import { type Ask, allowOnce, LIST, type Moment, type Thread } from "../app/sidebar"
import { Loop, OPEN, READ, Workspace } from "../app/Workspace"
import type { Place } from "../app/window"
import type { Clip } from "../clip"

const T = film.beats

/** A Codex request: it names the folder the command runs in. */
const ask: Ask = {
  words: "Wants to run a command.",
  command: ["npm run migrate"],
  directory: "/Users/sam/repos/support-bot",
}
const migration: Thread = { id: "migration", title: "Run the migration", state: "working" }
const tests: Thread = { id: "tests", title: "Flaky test triage", state: "working" }
const copy: Thread = { id: "copy", title: "Landing copy pass", state: "working" }

const moments: readonly Moment[] = [
  { at: 0, threads: [migration, tests, copy, OPEN, READ] },
  { at: T.first, threads: [{ ...tests, state: "finished" }, migration, copy, OPEN, READ] },
  {
    at: T.asks,
    threads: [
      { ...migration, state: "approve", ask },
      { ...tests, state: "finished" },
      copy,
      OPEN,
      READ,
    ],
  },
  { at: T.goes, threads: [{ ...tests, state: "finished" }, migration, copy, OPEN, READ] },
  {
    at: T.done,
    threads: [
      { ...migration, state: "finished" },
      { ...tests, state: "finished" },
      copy,
      OPEN,
      READ,
    ],
  },
]
const button = allowOnce(ask)
const stops = [
  { at: 0, x: 226, y: LIST + 140 },
  { at: T.press - 0.8, x: button.x + 8, y: LIST + button.y + 2, press: T.press },
  { at: T.goes + 0.5, x: 226, y: LIST + 140 },
]
const places: Record<Clip["id"], Place> = {
  wide: { x: 16, y: 16, scale: 1.1 },
  tall: { x: 16, y: 16, scale: 1.4 },
}

export function AppAttended({ l }: { l: Clip }) {
  const t = useCurrentFrame() / useVideoConfig().fps
  const scene = (id: string, at: number) => (
    <Workspace
      id={id}
      t={at}
      spin={t}
      place={places[l.id]}
      moments={moments}
      press={T.press}
      stops={stops}
      pointer={{ from: T.pointer, to: T.goes + 0.7 }}
    />
  )
  return (
    <Stage {...l.frame}>
      {scene("window", t)}
      <Loop id="loop" t={t} back={T.back} first={scene("first", 0)} />
    </Stage>
  )
}
