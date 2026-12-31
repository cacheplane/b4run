import { BeforeAfter } from "../BeforeAfter"
import figures from "../figures.module.css"
import styles from "./release-0-14.module.css"
import { type ActivityItem, LABELS } from "./scenario"

/** The merged line, then the calls behind it with what each was given. */
function Lookups({ row, steps }: ActivityItem) {
  return (
    <>
      <div data-row data-tone="ok" className={figures.statusRow}>
        <span>{row}</span>
      </div>
      <ul className={styles.calls}>
        {steps.map((step) => (
          <li key={step.fields.map(({ value }) => value).join()}>
            {step.row}{" "}
            <small>{step.fields.map(({ key, value }) => `${key}: ${value}`).join(", ")}</small>
          </li>
        ))}
      </ul>
    </>
  )
}

/** Two recorded lookups as the activity kit shows them, without and with `display`. */
export function MergedLabels() {
  const { before, after, beforeLabel, afterLabel } = LABELS
  return (
    <BeforeAfter
      beforeLabel={beforeLabel}
      afterLabel={afterLabel}
      before={<Lookups {...before} />}
      after={<Lookups {...after} />}
    />
  )
}
