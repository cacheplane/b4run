"use client"

import { useId } from "react"
import figures from "../figures.module.css"
import { SideBySidePane } from "../SideBySide"
import { useRadioGroup } from "../use-radio-group"
import { ANSWERS, CASES, type CaseId, CASES_COPY as COPY, OPENING_CASE, TESTS } from "./scenario"
import styles from "./software-factory.module.css"

const CASE_IDS: readonly CaseId[] = CASES.map(({ id }) => id)

/** Five systems that were called a factory, or could be, against the post's four tests. */
export function FactoryTests() {
  const questionId = useId()
  const { value, groupProps, optionProps } = useRadioGroup(CASE_IDS, OPENING_CASE)
  const shown = CASES.find(({ id }) => id === value)
  if (!shown) return null
  return (
    <>
      <p id={questionId} className={styles.note}>
        {COPY.question}
      </p>
      <div
        {...groupProps}
        role="radiogroup"
        aria-labelledby={questionId}
        className={figures.segmented}
      >
        {CASES.map(({ id, label }) => (
          <button key={id} {...optionProps(id)}>
            {label}
          </button>
        ))}
      </div>
      <SideBySidePane label={shown.label}>
        <p role="status" className={styles.verdict}>
          {shown.verdict}
        </p>
        <dl className={styles.tests}>
          {TESTS.map((test, index) => {
            const given = shown.answers[index]
            if (!given) return null
            const { text, tone } = ANSWERS[given.answer]
            return (
              <div key={test}>
                <dt>{test}</dt>
                <dd>
                  <div
                    data-answer
                    className={figures.statusRow}
                    {...(tone ? { "data-tone": tone } : {})}
                  >
                    <span>{text}</span>
                  </div>
                  <p className={styles.note}>{given.because}</p>
                </dd>
              </div>
            )
          })}
        </dl>
      </SideBySidePane>
      <p className={styles.source}>
        {COPY.source}:{" "}
        {shown.source ? <a href={shown.source.href}>{shown.source.label}</a> : COPY.noSource}.{" "}
        {COPY.reading}
      </p>
    </>
  )
}
