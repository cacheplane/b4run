"use client"

import { useId } from "react"
import figures from "../figures.module.css"
import { SideBySide, SideBySidePane } from "../SideBySide"
import { useRadioGroup } from "../use-radio-group"
import { Facts } from "./Facts"
import styles from "./release-0-13.module.css"
import { THREADS_COPY as COPY, OPENING_CASE, THREAD_CASES, type ThreadCaseId } from "./scenario"

const CASE_IDS: readonly ThreadCaseId[] = THREAD_CASES.map(({ id }) => id)

/** What the resolver's table says for a thread, beside what the thread runs in. */
export function ThreadSandboxes() {
  const questionId = useId()
  const { value, groupProps, optionProps } = useRadioGroup(CASE_IDS, OPENING_CASE)
  const { target, thread, tone, row, note } =
    THREAD_CASES.find(({ id }) => id === value) ?? THREAD_CASES[0]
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
        {THREAD_CASES.map(({ id, label }) => (
          <button key={id} {...optionProps(id)}>
            {label}
          </button>
        ))}
      </div>
      <p role="status" className={styles.note}>
        {note}
      </p>
      <SideBySide>
        <SideBySidePane label={COPY.target}>
          <Facts facts={target} />
        </SideBySidePane>
        <SideBySidePane label={COPY.thread}>
          <div data-row data-tone={tone} className={figures.statusRow}>
            <span>{row}</span>
          </div>
          <Facts facts={thread} />
        </SideBySidePane>
      </SideBySide>
    </>
  )
}
