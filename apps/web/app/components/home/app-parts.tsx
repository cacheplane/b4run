import type { ReactNode } from "react"
import ui from "./app-ui.module.css"
import { type MarkState, StateMark } from "./marks"
import v from "./visuals.module.css"

/* Pieces of the Agent Workspace interface shared by the window and the
   capability visuals. All of it is a picture, spans and never controls, except
   what ApprovalDemo passes in. */

/** A capability card's picture: one named image to assistive technology. */
export function Visual({
  label,
  children,
}: {
  readonly label: string
  readonly children: ReactNode
}) {
  return (
    <div role="img" aria-label={label} className={`${ui.app} ${v.visual}`}>
      <div aria-hidden="true" className={v.inner}>
        {children}
      </div>
    </div>
  )
}

export function SheetHead({ title, action }: { readonly title: string; readonly action?: string }) {
  return (
    <span className={v.sheetHead}>
      <span className={v.sheetTitle}>{title}</span>
      {action ? <Pill tone="outline">{action}</Pill> : null}
    </span>
  )
}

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
export function CountTiles({
  needYou,
  working = 2,
}: {
  readonly needYou: number
  readonly working?: number
}) {
  const tiles: readonly { state: MarkState; count: number; label: string }[] = [
    { state: "approve", count: needYou, label: "Need you" },
    { state: "working", count: working, label: "Working" },
    { state: "finished", count: 1, label: "Finished" },
  ]
  return (
    <div className={ui.tiles}>
      {tiles.map(({ state, count, label }) => (
        <div key={label} className={ui.tile}>
          <span className={ui.tileCount} {...(count === 0 ? { "data-zero": "" } : {})}>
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

/** `actions` replaces the drawn buttons with working ones. */
export function ApprovalCard({
  actions,
  pointer,
  children,
}: {
  readonly pointer?: ReactNode
  readonly actions?: ReactNode
  readonly children?: ReactNode
}) {
  return (
    <div className={ui.card} data-card="">
      {children}
      <span className={ui.cardTitle}>{APPROVAL.thread}</span>
      <span className={ui.cardAsk}>Wants to run a command.</span>
      <code className={ui.command}>{APPROVAL.command}</code>
      <span className={ui.cardWhere}>in /Users/sam/repos/support-bot</span>
      <span className={ui.cardActions}>
        {actions ?? (
          <>
            <Pill tone="ink">Allow once{pointer}</Pill>
            <Pill>Deny</Pill>
            <span className={ui.hide}>Hide</span>
          </>
        )}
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

const SPOKEN: Partial<Record<MarkState, string>> = {
  approve: "needs you",
  working: "working",
  finished: "finished",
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
    <span
      className={ui.row}
      data-thread={title}
      {...(selected ? { "data-selected": "" } : {})}
      {...(state === "approve" ? { "data-waiting": "" } : {})}
    >
      <span>
        {title}
        {state && SPOKEN[state] ? <span className="sr-only">, {SPOKEN[state]}</span> : null}
      </span>
      {state ? <StateMark state={state} /> : null}
    </span>
  )
}
