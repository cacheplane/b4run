"use client"

import { useId } from "react"
import figures from "../figures.module.css"
import { SideBySide, SideBySidePane } from "../SideBySide"
import { useRadioGroup } from "../use-radio-group"
import styles from "./release-0-8.module.css"
import { CALLS, type CallId, CALLS_COPY as COPY, OPENING_CALL } from "./scenario"

const CALL_IDS: readonly CallId[] = CALLS.map(({ id }) => id)

/** Four recorded calls to one route, each through the same three questions. */
export function CallGates() {
  const questionId = useId()
  const { value, groupProps, optionProps } = useRadioGroup(CALL_IDS, OPENING_CALL)
  const shown = CALLS.find(({ id }) => id === value)
  if (!shown) return null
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
        {CALLS.map(({ id, label }) => (
          <button key={id} {...optionProps(id)}>
            {label}
          </button>
        ))}
      </div>
      <p role="status" className={styles.summary}>
        {shown.summary}
      </p>
      <SideBySide>
        {COPY.gates.map((gate, index) => {
          const answer = shown.gates[index]
          return (
            <SideBySidePane key={gate} label={gate}>
              <div
                data-answer
                className={figures.statusRow}
                {...(answer?.tone ? { "data-tone": answer.tone } : {})}
              >
                <span>{answer?.text}</span>
              </div>
              {answer?.note ? <p className={styles.note}>{answer.note}</p> : null}
            </SideBySidePane>
          )
        })}
      </SideBySide>
      <dl className={styles.fields}>
        <dt>{COPY.result}</dt>
        <dd>{shown.result ?? COPY.noResult}</dd>
        {shown.approvedResult ? (
          <>
            <dt>{COPY.approvedResult}</dt>
            <dd>{shown.approvedResult}</dd>
          </>
        ) : null}
      </dl>
    </>
  )
}
