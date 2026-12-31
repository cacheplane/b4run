"use client"

import { useId } from "react"
import figures from "../figures.module.css"
import { SideBySide, SideBySidePane } from "../SideBySide"
import { StepperControls, useStepper } from "../Stepper"
import { useRadioGroup } from "../use-radio-group"
import { ENDINGS_COPY as COPY, ENDINGS, type EndingId, OPENING_ENDING } from "./scenario"
import styles from "./ToolStepEndings.module.css"

type Ending = (typeof ENDINGS)[number]

const ENDING_IDS: readonly EndingId[] = ENDINGS.map(({ id }) => id)

/** One tool call followed event by event, to each of the ways its run can end. */
export function ToolStepEndings() {
  const questionId = useId()
  const { value, groupProps, optionProps } = useRadioGroup(ENDING_IDS, OPENING_ENDING)
  const ending = ENDINGS.find(({ id }) => id === value) ?? ENDINGS[0]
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
      <EndingEvents key={ending.id} ending={ending} />
    </>
  )
}

/** Keyed by its ending, so each one opens on its last event. */
function EndingEvents({ ending: { call, steps } }: { readonly ending: Ending }) {
  const stepper = useStepper(steps.length)
  const current = steps[stepper.index]
  const step = current?.step
  return (
    <>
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
              >
                <b>{event.type}</b> <span>{event.detail.join(" · ")}</span>
              </li>
            ))}
          </ol>
        </SideBySidePane>
        <SideBySidePane label={COPY.step}>
          <div
            data-row
            className={figures.statusRow}
            {...(step?.settled ? { "data-tone": "highlight" } : {})}
          >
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
