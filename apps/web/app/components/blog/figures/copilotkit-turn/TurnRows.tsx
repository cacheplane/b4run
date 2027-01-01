import { BeforeAfter } from "../BeforeAfter"
import figures from "../figures.module.css"
import { Block } from "./Block"
import styles from "./copilotkit-turn.module.css"
import { ROWS_COPY as COPY, QUESTION, ROWS } from "./scenario"

function Row({ kind, text }: { readonly kind: string; readonly text: string }) {
  return (
    <li>
      <div data-row className={figures.statusRow}>
        <span>
          <span className={styles.kind}>{kind}</span>
          {text}
        </span>
      </div>
    </li>
  )
}

/** One recorded turn: a row for every message, and the same messages merged into a block. */
export function TurnRows() {
  return (
    <>
      <p className={styles.line}>
        <b>{COPY.asked}:</b> {QUESTION}
      </p>
      <BeforeAfter
        beforeLabel={COPY.before}
        afterLabel={COPY.after}
        before={
          <>
            <ol className={styles.rows}>
              {ROWS.before.map(({ kind, text, cards }) => {
                const call = cards?.[0]
                if (kind === "reasoning")
                  return <Row key={text} kind={COPY.reasoning} text={text} />
                if (call) return <Row key={call} kind={COPY.call} text={call} />
                return <Row key={text} kind={COPY.answer} text={text} />
              })}
            </ol>
            <p className={styles.count}>{COPY.countBefore}</p>
          </>
        }
        after={
          <>
            <ol className={styles.rows}>
              {ROWS.after.map(({ text, block }) =>
                block ? (
                  <li key="block">
                    <Block block={block} tone="highlight" />
                  </li>
                ) : (
                  <Row key={text} kind={COPY.answer} text={text} />
                ),
              )}
            </ol>
            <p className={styles.count}>{COPY.countAfter}</p>
          </>
        }
      />
    </>
  )
}
