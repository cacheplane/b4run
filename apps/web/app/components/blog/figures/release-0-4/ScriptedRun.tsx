"use client"

import figures from "../figures.module.css"
import { SideBySide, SideBySidePane } from "../SideBySide"
import { StepperControls, useStepper } from "../Stepper"
import { RUN_COPY as COPY, OPENING_STEP, RUN_STEPS, type StepKind } from "./scenario"
import styles from "./TestFigures.module.css"

/** The scripted parts stand out: they are all the harness replaced. */
const TONES: Readonly<Record<StepKind, string | undefined>> = {
  input: undefined,
  real: "ok",
  scripted: "highlight",
}

/** One recorded harness run, step by step, with who produced each step. */
export function ScriptedRun() {
  const stepper = useStepper(RUN_STEPS.length, OPENING_STEP)
  const current = RUN_STEPS[stepper.index]
  if (!current) return null
  const tone = TONES[current.kind]
  return (
    <>
      <SideBySide>
        <SideBySidePane label={COPY.steps}>
          <ol className={styles.steps}>
            {RUN_STEPS.map(({ title, kind }, index) => (
              <li key={title} aria-current={index === stepper.index ? "step" : undefined}>
                <span>{title}</span> <small>{COPY.tags[kind]}</small>
              </li>
            ))}
          </ol>
        </SideBySidePane>
        <SideBySidePane label={COPY.recorded}>
          <div className={styles.recorded}>
            <div data-row className={figures.statusRow} {...(tone ? { "data-tone": tone } : {})}>
              <span>{COPY.kinds[current.kind]}</span>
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
      <StepperControls stepper={stepper} label={`${current.title}. ${COPY.kinds[current.kind]}.`} />
    </>
  )
}
