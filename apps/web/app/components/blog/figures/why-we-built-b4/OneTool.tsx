import { BeforeAfter } from "../BeforeAfter"
import figures from "../figures.module.css"
import { SideBySidePane } from "../SideBySide"
import { ONE_TOOL } from "./scenario"
import styles from "./why-we-built-b4.module.css"

function Files({ files }: { readonly files: typeof ONE_TOOL.before.files }) {
  return (
    <dl className={styles.fields}>
      {files.map(({ file, code }) => (
        <div key={file} data-file>
          <dt>{file}</dt>
          <dd>
            <code className={styles.code}>{code}</code>
          </dd>
        </div>
      ))}
    </dl>
  )
}

/** One greet tool wired by hand and as a B4.run file, and the definition both sent the model. */
export function OneTool() {
  const { before, after, sent } = ONE_TOOL
  return (
    <div className={styles.stack}>
      <BeforeAfter
        beforeLabel={before.label}
        afterLabel={after.label}
        before={<Files files={before.files} />}
        after={<Files files={after.files} />}
      />
      <SideBySidePane label={sent.label}>
        <div className={figures.statusRow} data-tone="ok">
          <span>{sent.status}</span>
        </div>
        <code className={styles.code}>{sent.definition}</code>
      </SideBySidePane>
    </div>
  )
}
