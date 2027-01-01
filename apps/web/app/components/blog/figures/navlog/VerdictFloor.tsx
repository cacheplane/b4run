"use client"

import { type ReactNode, useId } from "react"
import figures from "../figures.module.css"
import { SideBySide, SideBySidePane } from "../SideBySide"
import { useRadioGroup } from "../use-radio-group"
import styles from "./navlog.module.css"
import {
  arrivalTime,
  VERDICT_COPY as COPY,
  OPENING_VERDICT,
  VERDICTS,
  type VerdictId,
} from "./scenario"

const IDS: readonly VerdictId[] = VERDICTS.map(({ id }) => id)

interface CallProps {
  readonly label: string
  readonly level: string
  readonly tone?: string | undefined
  readonly children?: ReactNode
}

function Call({ label, level, tone, children }: CallProps) {
  return (
    <SideBySidePane label={label}>
      <div className={styles.verdict}>
        <div data-level className={figures.statusRow} {...(tone ? { "data-tone": tone } : {})}>
          <span>{level}</span>
        </div>
        {children}
      </div>
    </SideBySidePane>
  )
}

/** The model's call, the floor code computed, and the call the app shows. */
export function VerdictFloor() {
  const questionId = useId()
  const { value, groupProps, optionProps } = useRadioGroup(IDS, OPENING_VERDICT)
  const chosen = VERDICTS.find(({ id }) => id === value) ?? VERDICTS[0]
  const { model, floor, arrival, shown, summary } = chosen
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
        {VERDICTS.map(({ id, label }) => (
          <button key={id} {...optionProps(id)}>
            {label}
          </button>
        ))}
      </div>
      <p role="status" className={styles.summary}>
        {summary}
      </p>
      <SideBySide>
        <Call label={COPY.model} level={model.level}>
          <p>{model.reason}</p>
        </Call>
        <Call label={COPY.floor} level={floor.level}>
          <dl className={styles.fields}>
            <div>
              <dt>
                {arrival.airport}, {COPY.now}
              </dt>
              <dd>{arrival.categoryNow}</dd>
            </div>
            <div>
              <dt>
                {arrival.airport}, {COPY.arrival} ({arrivalTime(chosen)})
              </dt>
              <dd>{arrival.categoryAtTime}</dd>
            </div>
            <div>
              <dt>{COPY.reasons}</dt>
              <dd>{floor.reasons.length > 0 ? floor.reasons.join(", ") : COPY.noReasons}</dd>
            </div>
          </dl>
        </Call>
        <Call
          label={COPY.shown}
          level={shown.level}
          tone={shown.raisedFrom ? "highlight" : undefined}
        >
          {shown.note ? <p>{shown.note}</p> : null}
          <p>
            {shown.raisedFrom ? `${COPY.agentSaid(shown.raisedFrom)} ` : null}
            {shown.reason}
          </p>
        </Call>
      </SideBySide>
    </>
  )
}
