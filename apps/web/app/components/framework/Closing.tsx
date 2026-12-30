import type { ReactNode } from "react"
import { scaffoldTree } from "../homepage/scaffold-tree"
import { Button } from "../ui/Button"
import { CopyCommand } from "../ui/CopyCommand"
import styles from "./framework.module.css"

/** The last panel of a landing page: one line, and what to do next (`children`). */
export function ClosingPanel({
  title,
  copy,
  children,
}: {
  readonly title: string
  readonly copy: string
  readonly children: ReactNode
}) {
  return (
    <section data-ui="section" aria-labelledby="closing-title">
      <div data-ui="container">
        <div data-ui="panel" data-tone="tint" className={styles.closing}>
          <div>
            <h2 id="closing-title" className="text-section">
              {title}
            </h2>
            <p>{copy}</p>
          </div>
          <div className={styles.actions}>{children}</div>
        </div>
      </div>
    </section>
  )
}

export function Closing() {
  return (
    <ClosingPanel
      title="Start with one folder."
      copy="One command makes the app, with an agent and a test in it."
    >
      <Button
        href="/docs/getting-started"
        variant="accent"
        data-cta-id="framework_get_started_closing"
      >
        Get started
      </Button>
      <CopyCommand command={scaffoldTree.command} surface="framework" />
    </ClosingPanel>
  )
}
