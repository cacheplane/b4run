import { BeforeAfter } from "../BeforeAfter"
import figures from "../figures.module.css"
import styles from "./release-0-13.module.css"
import { ALWAYS, type AlwaysCall } from "./scenario"

interface SideProps {
  readonly calls: readonly AlwaysCall[]
  readonly saved: string
}

function Side({ calls, saved }: SideProps) {
  return (
    <>
      {calls.map(({ thread, row, tone }) => (
        <div key={thread} className={styles.call}>
          <p>
            {thread}: <code>{ALWAYS.command}</code>
          </p>
          <div data-row className={figures.statusRow} {...(tone ? { "data-tone": tone } : {})}>
            <span>{row}</span>
          </div>
        </div>
      ))}
      <p className={styles.saved}>
        {ALWAYS.savedIn} {saved}.
      </p>
    </>
  )
}

/** The same call in two threads, before and after a thread could keep its own grants. */
export function AlwaysScope() {
  const { before, after } = ALWAYS
  return (
    <BeforeAfter
      beforeLabel={before.label}
      afterLabel={after.label}
      before={<Side calls={before.calls} saved={before.saved} />}
      after={<Side calls={after.calls} saved={after.saved} />}
    />
  )
}
