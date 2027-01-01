"use client"

import { useId } from "react"
import figures from "../figures.module.css"
import { SideBySide, SideBySidePane } from "../SideBySide"
import { useRadioGroup } from "../use-radio-group"
import { MODEL_COPY as COPY, MODEL_CHOICES, OPENING_MODEL } from "./scenario"
import styles from "./twenty-questions.module.css"

const MODEL_IDS = MODEL_CHOICES.map(({ id }) => id)

/** One app on two models: what each was sent, and what the app did with its calls. */
export function ModelSwitch() {
  const questionId = useId()
  const { value, groupProps, optionProps } = useRadioGroup(MODEL_IDS, OPENING_MODEL)
  const choice = MODEL_CHOICES.find(({ id }) => id === value)
  if (!choice) return null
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
        {MODEL_CHOICES.map(({ id, label }) => (
          <button key={id} {...optionProps(id)}>
            {label}
          </button>
        ))}
      </div>
      <SideBySide>
        <SideBySidePane label={COPY.request}>
          <dl className={styles.fields}>
            {choice.fields.map(({ name, value: sent, change }) => (
              <div key={name} data-field data-changed={change === "Changed" ? "" : undefined}>
                <dt>
                  {name} {change ? <span>{change}</span> : null}
                </dt>
                <dd>{sent}</dd>
              </div>
            ))}
          </dl>
        </SideBySidePane>
        <SideBySidePane label={COPY.app}>
          <div className={styles.rows}>
            {choice.calls.map(({ text, note, tone }) => (
              <div key={text} data-row className={figures.statusRow} data-tone={tone}>
                <span>{text}</span> <small>{note}</small>
              </div>
            ))}
          </div>
        </SideBySidePane>
      </SideBySide>
      <p role="status" className={styles.verdict}>
        {choice.verdict}
      </p>
    </>
  )
}
