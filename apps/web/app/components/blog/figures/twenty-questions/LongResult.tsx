import { BeforeAfter } from "../BeforeAfter"
import { LIST_COPY as COPY, LONG_LIST } from "./scenario"
import styles from "./twenty-questions.module.css"

function Side({ requests, excerpt, rest }: typeof LONG_LIST.before) {
  return (
    <>
      <p className={styles.label}>{COPY.requests}</p>
      <dl className={styles.fields}>
        {requests.map(({ name, size, percent }) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>
              {size}
              <div aria-hidden="true" className={styles.bar}>
                <span style={{ width: `${percent}%` }} />
              </div>
            </dd>
          </div>
        ))}
      </dl>
      <p className={styles.label}>{COPY.result}</p>
      <div data-result className={styles.result}>
        {excerpt}
      </div>
      <p className={styles.rest}>{rest}</p>
    </>
  )
}

/** One long tool result, kept whole and offloaded: what each did to the requests. */
export function LongResult() {
  const { before, after } = LONG_LIST
  return (
    <BeforeAfter
      beforeLabel={before.label}
      afterLabel={after.label}
      before={<Side {...before} />}
      after={<Side {...after} />}
    />
  )
}
