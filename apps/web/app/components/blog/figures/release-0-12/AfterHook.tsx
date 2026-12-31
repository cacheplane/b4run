"use client"

import figures from "../figures.module.css"
import { SideBySide, SideBySidePane } from "../SideBySide"
import { Choice } from "./Choice"
import { EventList } from "./EventList"
import styles from "./release-0-12.module.css"
import { AFTER_CASES, AFTER_COPY as COPY, OPENING_AFTER_CASE, UNWRAPPED_NOTE } from "./scenario"

/** One `after` hook answering three final messages, and what the client received. */
export function AfterHook() {
  return (
    <Choice question={COPY.question} cases={AFTER_CASES} opening={OPENING_AFTER_CASE}>
      {({ before, after, wrote, returned, shown, shownTone, kept }) => (
        <>
          <SideBySide>
            <SideBySidePane label={COPY.events}>
              <EventList events={before} />
              <p className={styles.hook}>{COPY.hook}</p>
              <EventList events={after} />
            </SideBySidePane>
            <SideBySidePane label={COPY.message}>
              <dl className={styles.stacked}>
                <dt>{COPY.wrote}</dt>
                <dd data-field="wrote">{wrote}</dd>
                <dt>{COPY.returned}</dt>
                <dd data-field="returned">{returned}</dd>
                <dt>{COPY.shown}</dt>
                <dd data-field="shown" data-tone={shownTone} className={figures.statusRow}>
                  <span>{shown}</span>
                </dd>
                <dt>{COPY.kept}</dt>
                <dd data-field="kept">{kept}</dd>
              </dl>
            </SideBySidePane>
          </SideBySide>
          <p className={styles.note}>{UNWRAPPED_NOTE}</p>
        </>
      )}
    </Choice>
  )
}
