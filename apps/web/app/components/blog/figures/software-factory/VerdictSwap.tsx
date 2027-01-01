import { BeforeAfter } from "../BeforeAfter"
import figures from "../figures.module.css"
import { VERDICT, type VerdictRow } from "./scenario"
import styles from "./software-factory.module.css"

function Rows({ rows }: { readonly rows: readonly VerdictRow[] }) {
  return (
    <dl className={styles.rows}>
      {rows.map(({ question, text, tone }) => (
        <div key={question}>
          <dt>{question}</dt>
          <dd className={figures.statusRow} {...(tone ? { "data-tone": tone } : {})}>
            <span>{text}</span>
          </dd>
        </div>
      ))}
    </dl>
  )
}

/** One candidate that overwrites its own build, before and after the verifier's fixes. */
export function VerdictSwap() {
  return (
    <>
      <p className={styles.verdict}>{VERDICT.candidateLabel}</p>
      <p className={styles.candidate}>{VERDICT.candidate}</p>
      <BeforeAfter
        beforeLabel={VERDICT.beforeLabel}
        before={<Rows rows={VERDICT.before} />}
        afterLabel={VERDICT.afterLabel}
        after={<Rows rows={VERDICT.after} />}
      />
      <p className={styles.source}>{VERDICT.source}</p>
    </>
  )
}
