import type { ReactNode } from "react"
import styles from "./figures.module.css"

/** Panes in one row, stacked on phones. */
export function SideBySide({ children }: { readonly children: ReactNode }) {
  return <div className={styles.panes}>{children}</div>
}

interface SideBySidePaneProps {
  readonly label: string
  readonly children: ReactNode
}

/** One white pane, named by the label at its top. */
export function SideBySidePane({ label, children }: SideBySidePaneProps) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a pane groups content, not form fields.
    <div role="group" aria-label={label} className={styles.pane}>
      <p aria-hidden="true" className={styles.paneLabel}>
        {label}
      </p>
      {children}
    </div>
  )
}
