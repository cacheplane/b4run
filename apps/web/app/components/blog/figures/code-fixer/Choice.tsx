"use client"

import { type ReactNode, useId } from "react"
import figures from "../figures.module.css"
import { useRadioGroup } from "../use-radio-group"
import styles from "./code-fixer.module.css"

interface ChoiceProps<Case> {
  readonly question: string
  readonly cases: readonly Case[]
  readonly opening: string
  readonly note: string
  readonly children: (chosen: Case) => ReactNode
}

/**
 * A question with one button per recorded case, and the chosen case below it. Its
 * summary is the figure's live region: focus stays on the button that was pressed.
 */
export function Choice<
  Case extends { readonly id: string; readonly label: string; readonly summary: string },
>({ question, cases, opening, note, children }: ChoiceProps<Case>) {
  const questionId = useId()
  const { value, groupProps, optionProps } = useRadioGroup(
    cases.map(({ id }) => id),
    opening,
  )
  const chosen = cases.find(({ id }) => id === value)
  return (
    <>
      <p id={questionId} className={styles.question}>
        {question}
      </p>
      <div
        {...groupProps}
        role="radiogroup"
        aria-labelledby={questionId}
        className={figures.segmented}
      >
        {cases.map(({ id, label }) => (
          <button key={id} {...optionProps(id)}>
            {label}
          </button>
        ))}
      </div>
      <p role="status" className={styles.summary}>
        {chosen?.summary}
      </p>
      {chosen && children(chosen)}
      <p className={styles.note}>{note}</p>
    </>
  )
}
