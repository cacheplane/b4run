"use client"

import { useId } from "react"
import figures from "../figures.module.css"
import { SideBySide, SideBySidePane } from "../SideBySide"
import { useRadioGroup } from "../use-radio-group"
import styles from "./edge-pool.module.css"
import { POOLS_COPY as COPY, OPENING_POOL, POOLS, type PoolId } from "./scenario"

const POOL_IDS: readonly PoolId[] = POOLS.map(({ id }) => id)

/** Four recorded requests through one isolate, with the pool in either place. */
export function PoolScope() {
  const questionId = useId()
  const { value, groupProps, optionProps } = useRadioGroup(POOL_IDS, OPENING_POOL)
  const { requests, second, verdict } = POOLS.find(({ id }) => id === value) ?? POOLS[0]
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
        {POOLS.map(({ id, label }) => (
          <button key={id} {...optionProps(id)}>
            {label}
          </button>
        ))}
      </div>
      <SideBySide>
        <SideBySidePane label={COPY.requests}>
          <ol className={styles.requests}>
            {requests.map(({ name, answered, outcome, note }) => (
              <li key={name}>
                <span>{name}</span>
                <div className={figures.statusRow} data-tone={answered ? "ok" : "danger"}>
                  <span>{outcome}</span> <small>{note}</small>
                </div>
              </li>
            ))}
          </ol>
        </SideBySidePane>
        <SideBySidePane label={COPY.second}>
          <dl className={styles.fields}>
            {second.map(({ label, value: recorded }) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{recorded}</dd>
              </div>
            ))}
          </dl>
        </SideBySidePane>
      </SideBySide>
      <p role="status" className={styles.verdict}>
        {verdict}
      </p>
    </>
  )
}
