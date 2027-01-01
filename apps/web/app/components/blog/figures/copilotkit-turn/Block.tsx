import figures from "../figures.module.css"
import styles from "./copilotkit-turn.module.css"
import type { DrawnRow } from "./observe"

/** The activity kit's block for a turn: its summary line, then its steps. */
export function Block({
  block,
  tone,
  steps = true,
}: {
  readonly block: NonNullable<DrawnRow["block"]>
  readonly tone?: "highlight" | undefined
  readonly steps?: boolean
}) {
  return (
    <>
      <div data-row data-tone={tone} className={figures.statusRow}>
        <span>
          {block.summary} {block.meta}
        </span>
      </div>
      {steps && (
        <ul className={styles.steps}>
          {block.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ul>
      )}
    </>
  )
}
