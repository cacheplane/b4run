"use client"

import { Fragment, useId } from "react"
import figures from "../figures.module.css"
import { SideBySide, SideBySidePane } from "../SideBySide"
import { useRadioGroup } from "../use-radio-group"
import { CHANGES, type ChangeId, CHANGES_COPY as COPY, OPENING_CHANGE } from "./scenario"
import styles from "./TestFigures.module.css"

const CHANGE_IDS: readonly ChangeId[] = CHANGES.map(({ id }) => id)

/** A pass is only a surprise while the tool is broken. */
const toneOf = (change: ChangeId, status: string) => {
  if (status !== "passed") return "danger"
  return change === "tool" ? "highlight" : "ok"
}

/** Three edits to the app, and whether the post's two tests noticed each. */
export function WouldTestNotice() {
  const questionId = useId()
  const { value, groupProps, optionProps } = useRadioGroup(CHANGE_IDS, OPENING_CHANGE)
  const { change, tests, verdict } = CHANGES.find(({ id }) => id === value) ?? CHANGES[0]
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
        {CHANGES.map(({ id, label }) => (
          <button key={id} {...optionProps(id)}>
            {label}
          </button>
        ))}
      </div>
      <SideBySide>
        <SideBySidePane label={COPY.change}>
          <dl className={styles.fields}>
            <div>
              <dt>{COPY.file}</dt>
              <dd>{change.file}</dd>
            </div>
            <div>
              <dt>{COPY.before}</dt>
              <dd>{change.from}</dd>
            </div>
            <div>
              <dt>{COPY.after}</dt>
              <dd>{change.to}</dd>
            </div>
          </dl>
        </SideBySidePane>
        <SideBySidePane label={COPY.tests}>
          <div className={styles.tests}>
            {tests.map(({ title, status, error }) => (
              <Fragment key={title}>
                <div data-test className={figures.statusRow} data-tone={toneOf(value, status)}>
                  <span>{title}</span> <small>{status}</small>
                </div>
                {error ? <p>{error}</p> : null}
              </Fragment>
            ))}
          </div>
        </SideBySidePane>
      </SideBySide>
      <p role="status" className={styles.verdict}>
        {verdict}
      </p>
    </>
  )
}
