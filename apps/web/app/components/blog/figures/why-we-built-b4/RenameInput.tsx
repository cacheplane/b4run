"use client"

import { useId } from "react"
import figures from "../figures.module.css"
import { SideBySide, SideBySidePane } from "../SideBySide"
import { useRadioGroup } from "../use-radio-group"
import { NOTICES, OPENING_NOTICE, RENAME } from "./scenario"
import styles from "./why-we-built-b4.module.css"

const NOTICE_IDS = NOTICES.map(({ id }) => id)

function Fields({
  fields,
}: {
  readonly fields: readonly { readonly label: string; readonly value: string }[]
}) {
  return (
    <dl className={styles.fields}>
      {fields.map(({ label, value }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>
            <code className={styles.code}>{value}</code>
          </dd>
        </div>
      ))}
    </dl>
  )
}

/** One renamed input, and whether the test, the schema and the prompt followed. */
export function RenameInput() {
  const questionId = useId()
  const { value, groupProps, optionProps } = useRadioGroup(NOTICE_IDS, OPENING_NOTICE)
  const notice = NOTICES.find(({ id }) => id === value)
  if (!notice) return null
  return (
    <>
      <p id={questionId} className={styles.question}>
        {RENAME.question}
      </p>
      <div
        {...groupProps}
        role="radiogroup"
        aria-labelledby={questionId}
        className={figures.segmented}
      >
        {NOTICES.map(({ id, label }) => (
          <button key={id} {...optionProps(id)}>
            {label}
          </button>
        ))}
      </div>
      <p role="status" className={styles.summary}>
        {notice.summary}
      </p>
      <SideBySide>
        <SideBySidePane label={RENAME.label}>
          <Fields fields={RENAME.fields} />
        </SideBySidePane>
        <SideBySidePane label={RENAME.result}>
          <div data-row className={figures.statusRow} data-tone={notice.tone}>
            <span>{notice.status}</span>
          </div>
          <Fields fields={notice.fields} />
        </SideBySidePane>
      </SideBySide>
    </>
  )
}
