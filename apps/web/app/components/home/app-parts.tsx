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

/** `needYou` is the number of cards the picture shows under the tiles. */
export function CountTiles({ needYou }: { readonly needYou: number }) {
  const tiles: readonly { state: MarkState; count: number; label: string }[] = [
    { state: "approve", count: needYou, label: "Need you" },
    { state: "working", count: 2, label: "Working" },
    { state: "finished", count: 1, label: "Finished" },
  ]
  return (
    <div className={ui.tiles}>
      {tiles.map(({ state, count, label }) => (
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

/** The one request every picture shows, on the Mac and on the phone. */
export const APPROVAL = {
  thread: "Run the migration",
  command: "npm run migrate",
} as const

export function ApprovalCard() {
  return (
    <div className={ui.card}>
      <span className={ui.cardTitle}>{APPROVAL.thread}</span>
      <span className={ui.cardAsk}>Wants to run a command.</span>
      <code className={ui.command}>{APPROVAL.command}</code>
      <span className={ui.cardWhere}>in /Users/sam/repos/support-bot</span>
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
