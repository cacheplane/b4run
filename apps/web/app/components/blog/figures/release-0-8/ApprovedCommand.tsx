import figures from "../figures.module.css"
import { SideBySide, SideBySidePane } from "../SideBySide"
import styles from "./release-0-8.module.css"
import { PROBE, type ProbeRow } from "./scenario"

function Answer({ question, text, output, tone }: ProbeRow) {
  return (
    <>
      <dt>{question}</dt>
      <dd data-probe>
        <div className={figures.statusRow} {...(tone ? { "data-tone": tone } : {})}>
          <span>{text}</span>
        </div>
        <p>
          {PROBE.output}: <samp>{output}</samp>
        </p>
      </dd>
    </>
  )
}

/** One approved shell command, run on the host and in the Docker sandbox. */
export function ApprovedCommand() {
  return (
    <>
      <p className={styles.question}>{PROBE.commandLabel}</p>
      <p className={styles.command}>
        <code>{PROBE.command}</code>
      </p>
      <SideBySide>
        {PROBE.panes.map(({ label, rows }) => (
          <SideBySidePane key={label} label={label}>
            <dl className={styles.probe}>
              {rows.map((row) => (
                <Answer key={row.question} {...row} />
              ))}
            </dl>
          </SideBySidePane>
        ))}
      </SideBySide>
    </>
  )
}
