import demo from "./demo.module.css"

export interface Signal {
  readonly id: string
  /** What acted: a call, a file or a command. */
  readonly subject: string
  /** What came of it, reading on from the subject. */
  readonly outcome: string
}

/**
 * One visible line under a demo that says what its current state means. Every
 * line shares a cell, so a longer one never moves the page. Not a live region:
 * each demo announces its own change in more detail.
 */
export function DemoSignal({
  signals,
  active,
}: {
  readonly signals: readonly Signal[]
  readonly active: string
}) {
  return (
    <div className={`${demo.stage} ${demo.signal}`} data-signal="">
      {signals.map(({ id, subject, outcome }) => {
        const on = id === active
        return (
          <p key={id} data-active={on} aria-hidden={on ? undefined : true}>
            <code>{subject}</code> {outcome}
          </p>
        )
      })}
    </div>
  )
}
