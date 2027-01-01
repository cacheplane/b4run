"use client"

import figures from "../figures.module.css"
import { SideBySide, SideBySidePane } from "../SideBySide"
import { useRadioGroup } from "../use-radio-group"
import { Block } from "./Block"
import styles from "./copilotkit-turn.module.css"
import { ENTRY_COPY as COPY, ENTRIES, OPENING_ENTRY, rowsWithout } from "./scenario"

/** The recorded turn in CopilotKit's chat, with one of B4.run's `messageView` entries left out. */
export function SlotSwitch() {
  const { value, groupProps, optionProps } = useRadioGroup(ENTRIES, OPENING_ENTRY)
  const rows = rowsWithout(value)
  const blocks = rows.filter(({ block }) => block).length
  return (
    <>
      <p aria-hidden="true" className={styles.label}>
        {COPY.group}
      </p>
      <div {...groupProps} role="radiogroup" aria-label={COPY.group} className={figures.segmented}>
        {ENTRIES.map((entry) => (
          <button key={entry} {...optionProps(entry)}>
            {COPY.options[entry]}
          </button>
        ))}
      </div>
      <SideBySide>
        <SideBySidePane label={COPY.pane}>
          <ol className={styles.rows}>
            {rows.map(({ text, block, changed }, index) => {
              const tone = changed ? "highlight" : undefined
              return (
                // biome-ignore lint/suspicious/noArrayIndexKey: a recorded list; its blocks repeat.
                <li key={index}>
                  {block ? (
                    <Block block={block} tone={tone} steps={blocks === 1} />
                  ) : (
                    <div data-row data-tone={tone} className={figures.statusRow}>
                      <span>{text || COPY.empty}</span>
                    </div>
                  )}
                </li>
              )
            })}
          </ol>
        </SideBySidePane>
      </SideBySide>
      <p role="status" className={styles.result}>
        {COPY.result[value]}
      </p>
    </>
  )
}
