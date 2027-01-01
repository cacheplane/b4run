"use client"

import figures from "../figures.module.css"
import { SideBySide, SideBySidePane } from "../SideBySide"
import { Choice } from "./Choice"
import styles from "./code-fixer.module.css"
import { REVIEW_COPY as COPY, OPENING_REVIEW, REVIEW_CASES, REVIEWED } from "./scenario"

/** One reviewed fix, and what the export tool does when something has changed since. */
export function ExactBytes() {
  return (
    <Choice question={COPY.question} cases={REVIEW_CASES} opening={OPENING_REVIEW} note={COPY.note}>
      {({ change, digest, error }) => (
        <SideBySide>
          <SideBySidePane label={COPY.reviewed}>
            <dl className={styles.fields}>
              <dt>{COPY.fix}</dt>
              <dd>{REVIEWED.change}</dd>
              <dt>{COPY.digest}</dt>
              <dd>{REVIEWED.digest}</dd>
            </dl>
          </SideBySidePane>
          <SideBySidePane label={COPY.found}>
            <dl className={styles.fields}>
              <dt>{COPY.changed}</dt>
              <dd>{change}</dd>
              <dt>{COPY.digest}</dt>
              <dd>{digest}</dd>
            </dl>
            <div data-row className={figures.statusRow} data-tone={error ? "danger" : "ok"}>
              <span>{error ? COPY.refused : COPY.match}</span>
            </div>
            {error ? <code className={styles.recorded}>{error}</code> : null}
          </SideBySidePane>
        </SideBySide>
      )}
    </Choice>
  )
}
