"use client"

import figures from "../figures.module.css"
import { SideBySide, SideBySidePane } from "../SideBySide"
import { StepperControls, useStepper } from "../Stepper"
import styles from "./edge-pool.module.css"
import { LIFETIME_COPY as COPY, LIFETIME_STEPS, OPENING_STEP } from "./scenario"

/** What is still going at each moment of one recorded answer. */
export function PoolLifetime() {
  const stepper = useStepper(LIFETIME_STEPS.length, OPENING_STEP)
  const current = LIFETIME_STEPS[stepper.index]
  if (!current) return null
  // The handler is done and the pool is not: the state to notice.
  const neededAfterReturn = current.handler === "Returned" && current.usesLeft > 0
  const rows = [
    { label: COPY.handler, value: current.handler, done: current.handler === "Returned" },
    { label: COPY.run, value: current.run, done: current.run === "Settled" },
    { label: COPY.body, value: current.body, done: current.body === "Finished" },
    { label: COPY.pool, value: current.pool, done: current.pool === "Closed" },
  ]
  return (
    <>
      <SideBySide>
        <SideBySidePane label={COPY.steps}>
          <ol className={styles.steps}>
            {LIFETIME_STEPS.map(({ title, ms }, index) => (
              <li key={title} aria-current={index === stepper.index ? "step" : undefined}>
                <span>{title}</span> <small>{COPY.at(ms)}</small>
              </li>
            ))}
          </ol>
        </SideBySidePane>
        <SideBySidePane label={COPY.state}>
          <dl className={styles.state}>
            {rows.map(({ label, value, done }) => {
              const highlight = label === COPY.pool && neededAfterReturn
              const tone = highlight ? "highlight" : done ? "ok" : undefined
              return (
                <div
                  key={label}
                  data-row={label}
                  className={figures.statusRow}
                  {...(tone ? { "data-tone": tone } : {})}
                >
                  <dt>{label}</dt> <dd>{value}</dd>
                </div>
              )
            })}
          </dl>
        </SideBySidePane>
      </SideBySide>
      <StepperControls
        stepper={stepper}
        label={`${current.title}. ${COPY.pool}: ${current.pool}.`}
      />
    </>
  )
}
