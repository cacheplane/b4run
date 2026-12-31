"use client"

import figures from "../figures.module.css"
import { SideBySide, SideBySidePane } from "../SideBySide"
import { Choice } from "./Choice"
import styles from "./release-0-12.module.css"
import { SCHEMA_COPY as COPY, OPENING_SCHEMA_CASE, SCHEMA_CASES } from "./scenario"

/** One response schema, sent to a workflow route and to an agent route. */
export function SchemaApplied() {
  return (
    <Choice question={COPY.question} cases={SCHEMA_CASES} opening={OPENING_SCHEMA_CASE}>
      {({ path, status, tone, outcome, message, requests }) => (
        <SideBySide>
          <SideBySidePane label={COPY.sent}>
            <dl className={styles.fields}>
              <dt>{COPY.post}</dt>
              <dd>{path}</dd>
              <dt>{COPY.body}</dt>
              <dd>{COPY.field}</dd>
              <dt>{COPY.modelRequests}</dt>
              <dd data-field="requests">
                {requests.length === 0 ? (
                  COPY.none
                ) : (
                  <ol className={styles.requests}>
                    {requests.map(({ format, reply }) => (
                      <li key={reply}>
                        <span>{format}</span> <span>{reply}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </dd>
            </dl>
          </SideBySidePane>
          <SideBySidePane label={COPY.answered}>
            <div data-row data-tone={tone} className={figures.statusRow}>
              <span>{status}</span>
              <small>{outcome}</small>
            </div>
            <p className={styles.message}>{message}</p>
          </SideBySidePane>
        </SideBySide>
      )}
    </Choice>
  )
}
