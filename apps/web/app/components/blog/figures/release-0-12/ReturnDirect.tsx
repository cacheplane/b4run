"use client"

import figures from "../figures.module.css"
import { SideBySide, SideBySidePane } from "../SideBySide"
import { Choice } from "./Choice"
import { EventList } from "./EventList"
import styles from "./release-0-12.module.css"
import { DIRECT_COPY as COPY, DIRECT_CASES, OPENING_DIRECT_CASE, UNWRAPPED_NOTE } from "./scenario"

/** A `returnDirect` tool that throws first, and one that succeeds at once. */
export function ReturnDirect() {
  return (
    <Choice question={COPY.question} cases={DIRECT_CASES} opening={OPENING_DIRECT_CASE}>
      {({ turns }) => (
        <>
          <SideBySide>
            {turns.map(({ events, result, ended }, index) => (
              <SideBySidePane key={result} label={COPY.turn(index + 1)}>
                <EventList events={events} />
                <div
                  data-row
                  data-tone={ended ? "ok" : "highlight"}
                  className={`${figures.statusRow} ${styles.ending}`}
                >
                  <span>{ended ? COPY.ends : COPY.back}</span>
                </div>
              </SideBySidePane>
            ))}
          </SideBySide>
          <p className={styles.note}>{UNWRAPPED_NOTE}</p>
        </>
      )}
    </Choice>
  )
}
