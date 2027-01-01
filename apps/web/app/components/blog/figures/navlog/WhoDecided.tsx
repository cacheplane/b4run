"use client"

import figures from "../figures.module.css"
import { SideBySide, SideBySidePane } from "../SideBySide"
import { StepperControls, useStepper } from "../Stepper"
import styles from "./navlog.module.css"
import { PLAN_COPY as COPY, OPENING_STEP, PLAN_STEPS } from "./scenario"

/** One recorded flight plan, step by step, with who decided each step. */
export function WhoDecided() {
  const stepper = useStepper(PLAN_STEPS.length, OPENING_STEP)
  const current = PLAN_STEPS[stepper.index]
  if (!current) return null
  const { tone } = current
  return (
    <>
      <SideBySide>
        <SideBySidePane label={COPY.steps}>
          <ol className={styles.steps}>
            {PLAN_STEPS.map(({ title, decider }, index) => (
              <li key={title} aria-current={index === stepper.index ? "step" : undefined}>
                <span>{title}</span> <small>{COPY.deciders[decider]}</small>
              </li>
            ))}
          </ol>
        </SideBySidePane>
        <SideBySidePane label={COPY.recorded}>
          <div className={styles.recorded}>
            <div data-row className={figures.statusRow} {...(tone ? { "data-tone": tone } : {})}>
              <span>{current.says}</span>
            </div>
            <dl className={styles.fields}>
              {current.fields.map(({ label, value }) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </SideBySidePane>
      </SideBySide>
      <StepperControls stepper={stepper} label={`${current.title}. ${current.says}.`} />
    </>
  )
}
