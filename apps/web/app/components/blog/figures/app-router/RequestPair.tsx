import { SideBySide, SideBySidePane } from "../SideBySide"
import styles from "./app-router.module.css"
import { DELEGATION_COPY as COPY, DELEGATION } from "./scenario"

function Request({ fields }: { readonly fields: typeof DELEGATION.parent }) {
  return (
    <dl className={styles.fields}>
      {fields.map(({ label, value, note }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
          {note && <dd className={styles.note}>{note}</dd>}
        </div>
      ))}
    </dl>
  )
}

/** One delegation: what each agent's model was sent first, and the text that came back. */
export function RequestPair() {
  return (
    <>
      <SideBySide>
        <SideBySidePane label={COPY.parent}>
          <Request fields={DELEGATION.parent} />
        </SideBySidePane>
        <SideBySidePane label={COPY.child}>
          <Request fields={DELEGATION.child} />
        </SideBySidePane>
      </SideBySide>
      <dl className={`${styles.fields} ${styles.returned}`}>
        <div>
          <dt>{COPY.returned}</dt>
          <dd>{DELEGATION.returned}</dd>
        </div>
      </dl>
    </>
  )
}
