"use client"

import { useId, useState } from "react"
import figures from "../figures.module.css"
import { SideBySide, SideBySidePane } from "../SideBySide"
import { StepperControls, useStepper } from "../Stepper"
import { useRadioGroup } from "../use-radio-group"
import { ENDINGS_COPY as COPY, ENDINGS, type EndingId, OPENING_ENDING } from "./scenario"
import styles from "./ToolStepEndings.module.css"

const ENDING_IDS: readonly EndingId[] = ENDINGS.map(({ id }) => id)

/** How a settled call's row looks. A running one, waiting or not, has no tone. */
const TONES: Readonly<Record<string, string>> = {
  completed: "ok",
  failed: "danger",
  cancelled: "highlight",
}

/** One tool call followed event by event, in four of the recorded runs. */
export function ToolStepEndings() {
  const questionId = useId()
  const { value, groupProps, optionProps } = useRadioGroup(ENDING_IDS, OPENING_ENDING)
  const ending = ENDINGS.find(({ id }) => id === value) ?? ENDINGS[0]
  const { call, steps } = ending
  const stepper = useStepper(steps.length)
  // Each ending opens on its last event. The stepper is reset rather than keyed,
  // so its live region stays in the page and announces the new ending.
  const [shown, setShown] = useState(value)
  if (value !== shown) {
    setShown(value)
    stepper.reset()
  }
  const current = steps[stepper.index]
  const step = current?.step
  const tone = step && TONES[step.status]
  return (
    <>
      <p id={questionId} className={styles.question}>
        {COPY.question}
      </p>
      <div
        {...groupProps}
        role="radiogroup"
        aria-labelledby={questionId}
        className={figures.segmented}
      >
        {ENDINGS.map(({ id, label }) => (
          <button key={id} {...optionProps(id)}>
            {label}
          </button>
        ))}
      </div>
      <p className={styles.following}>{COPY.following(call)}</p>
      <SideBySide>
        <SideBySidePane label={COPY.events}>
          <ol className={styles.events}>
            {steps.map(({ event }, index) => (
              // Events still to come keep their space, so the buttons below stay put.
              <li
                // biome-ignore lint/suspicious/noArrayIndexKey: a fixed recording, and events repeat.
                key={index}
                aria-current={index === stepper.index ? "step" : undefined}
                {...(index > stepper.index ? { "data-ahead": "" } : {})}
                {...(event.otherCall ? { "data-other-call": "" } : {})}
              >
                <b>{event.type}</b> <span>{event.detail.join(" · ")}</span>
              </li>
            ))}
          </ol>
        </SideBySidePane>
        <SideBySidePane label={COPY.step}>
          <div data-row className={figures.statusRow} {...(tone ? { "data-tone": tone } : {})}>
            <span>{step?.row ?? COPY.notCalled}</span>
          </div>
          <dl className={styles.fields}>
            <dt>{COPY.call}</dt>
            <dd>{call}</dd>
            <dt>{COPY.status}</dt>
            <dd data-field="status">{step?.status ?? COPY.none}</dd>
            <dt>{COPY.label}</dt>
            <dd>{step?.label ?? COPY.none}</dd>
          </dl>
        </SideBySidePane>
      </SideBySide>
      <StepperControls
        stepper={stepper}
        label={`${current?.event.type}, ${step ? `status ${step.status}` : COPY.notCalled.toLowerCase()}`}
      />
    </>
  )
}
