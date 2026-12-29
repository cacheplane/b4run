import type { ReactNode } from "react"
import v from "./visuals.module.css"

/**
 * The line under a visual that moves or answers: what it shows now, and the
 * control that runs it again. Every `texts` entry is laid out unseen in the same
 * cell, so the line is as tall as its longest state and nothing below moves.
 */
export function DemoFoot({
  text,
  texts,
  announce,
  children,
}: {
  readonly text: string
  readonly texts: readonly string[]
  /** Read each new text out; only for one that answers the visitor's own press. */
  readonly announce?: boolean
  readonly children: ReactNode
}) {
  return (
    <div className={v.demoFoot}>
      <div className={v.lines}>
        <p data-line="" {...(announce ? { role: "status" } : {})}>
          {text}
        </p>
        {texts.map((line) => (
          <span key={line} aria-hidden="true" data-text={line} />
        ))}
      </div>
      {children}
    </div>
  )
}
