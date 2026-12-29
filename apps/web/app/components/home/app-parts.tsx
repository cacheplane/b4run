import type { ReactNode } from "react"
import ui from "./app-ui.module.css"
import { type MarkState, StateMark } from "./marks"

/* Pieces of the Agent Workspace interface shared by the window and the
   capability visuals. All of it is a picture: spans, never controls. */

export function TrafficLights() {
  return (
    <span className={ui.lights}>
      <span />
      <span />
      <span />
    </span>
  )
}

export function Pill({ children, tone }: { children: ReactNode; tone?: "ink" | "outline" }) {
  return (
    <span className={ui.pill} {...(tone ? { "data-tone": tone } : {})}>
      {children}
    </span>
  )
}

const TILES: readonly { state: MarkState; count: number; label: string }[] = [
  { state: "approve", count: 2, label: "Need you" },
  { state: "working", count: 2, label: "Working" },
  { state: "finished", count: 1, label: "Finished" },
]

export function CountTiles() {
  return (
    <div className={ui.tiles}>
      {TILES.map(({ state, count, label }) => (
        <div key={label} className={ui.tile}>
          <span className={ui.tileCount}>
            <StateMark state={state} />
            {count}
          </span>
          <span className={ui.tileLabel}>{label}</span>
        </div>
      ))}
    </div>
  )
}

export function ApprovalCard() {
  return (
    <div className={ui.card}>
      <span className={ui.cardTitle}>Approve the migration run</span>
      <span className={ui.cardAsk}>Wants to run a command.</span>
      <code className={ui.command}>npm run migrate</code>
      <span className={ui.cardWhere}>in /Users/dev/support-bot</span>
      <span className={ui.cardActions}>
        <Pill tone="ink">Allow once</Pill>
        <Pill>Deny</Pill>
        <span className={ui.hide}>Hide</span>
      </span>
    </div>
  )
}

export function QuestionCard() {
  return (
    <div className={ui.card}>
      <span className={ui.cardTitle}>Mirror outbox review</span>
      <span className={ui.cardAsk}>Keep the old column for one more release, or drop it now?</span>
      <span className={ui.cardActions}>
        <Pill>Keep it</Pill>
        <Pill>Drop it</Pill>
        <span className={ui.hide}>Hide</span>
      </span>
    </div>
  )
}

export function ThreadRow({
  title,
  state,
  selected,
}: {
  title: string
  state?: MarkState
  selected?: boolean
}) {
  return (
    <span className={ui.row} {...(selected ? { "data-selected": "" } : {})}>
      <span>{title}</span>
      {state ? <StateMark state={state} /> : null}
    </span>
  )
}
