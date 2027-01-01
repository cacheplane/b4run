"use client"

import { useId } from "react"
import figures from "../figures.module.css"
import { SideBySide, SideBySidePane } from "../SideBySide"
import { useRadioGroup } from "../use-radio-group"
import { OUTAGE_COPY as COPY, OPENING_OUTAGE, OUTAGES } from "./scenario"
import styles from "./twenty-questions.module.css"

const OUTAGE_IDS = OUTAGES.map(({ id }) => id)

function Rows({ rows }: { readonly rows: (typeof OUTAGES)[number]["requests"] }) {
  return (
    <div className={styles.rows}>
      {rows.map(({ text, note, tone }) => (
        <div key={text} data-row className={figures.statusRow} data-tone={tone}>
          <span>{text}</span> <small>{note}</small>
        </div>
      ))}
    </div>
  )
}

/** A provider that answers 500: every request it got, and what reached the chat. */
export function ProviderOutage() {
  const questionId = useId()
  const { value, groupProps, optionProps } = useRadioGroup(OUTAGE_IDS, OPENING_OUTAGE)
  const outage = OUTAGES.find(({ id }) => id === value)
  if (!outage) return null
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
        {OUTAGES.map(({ id, label }) => (
          <button key={id} {...optionProps(id)}>
            {label}
          </button>
        ))}
      </div>
      <SideBySide>
        <SideBySidePane label={COPY.requests}>
          <Rows rows={outage.requests} />
        </SideBySidePane>
        <SideBySidePane label={COPY.chat}>
          <Rows rows={outage.chat} />
        </SideBySidePane>
      </SideBySide>
      <p role="status" className={styles.verdict}>
        {outage.verdict}
      </p>
    </>
  )
}
