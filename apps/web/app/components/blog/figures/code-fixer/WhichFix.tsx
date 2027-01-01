"use client"

import figures from "../figures.module.css"
import { SideBySide, SideBySidePane } from "../SideBySide"
import { Choice } from "./Choice"
import styles from "./code-fixer.module.css"
import { FIX_COPY as COPY, FIXES, OPENING_FIX } from "./scenario"

interface SuiteProps {
  readonly label: string
  readonly tests: (typeof FIXES)[number]["visible"]
  /** A pass that turns out not to mean the fix is right. */
  readonly misleading?: boolean
}

function Suite({ label, tests, misleading = false }: SuiteProps) {
  return (
    <div className={styles.suite}>
      <p>{label}</p>
      {tests.map(({ name, passed, error }) => (
        <div key={name} data-test>
          <div
            className={figures.statusRow}
            data-tone={passed ? (misleading ? "highlight" : "ok") : "danger"}
          >
            <span>{name}</span> <small>{passed ? COPY.passed : COPY.failed}</small>
          </div>
          {error ? <code className={styles.recorded}>{error}</code> : null}
        </div>
      ))}
    </div>
  )
}

/** Four versions of one file, each through the test the model sees and the checks it doesn't. */
export function WhichFix() {
  return (
    <Choice question={COPY.question} cases={FIXES} opening={OPENING_FIX} note={COPY.note}>
      {({ lines, visible, independent }) => (
        <SideBySide>
          <SideBySidePane label={COPY.change}>
            {lines.length === 0 ? (
              <p>{COPY.none}</p>
            ) : (
              <code className={styles.recorded}>{lines.join("\n")}</code>
            )}
          </SideBySidePane>
          <SideBySidePane label={COPY.tests}>
            <Suite
              label={COPY.visible}
              tests={visible}
              misleading={independent.some(({ passed }) => !passed)}
            />
            <Suite label={COPY.independent} tests={independent} />
          </SideBySidePane>
        </SideBySide>
      )}
    </Choice>
  )
}
