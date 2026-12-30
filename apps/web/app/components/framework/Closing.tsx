import { scaffoldTree } from "../homepage/scaffold-tree"
import { Button } from "../ui/Button"
import { CopyCommand } from "../ui/CopyCommand"
import styles from "./framework.module.css"

export function Closing() {
  return (
    <section data-ui="section" aria-labelledby="closing-title">
      <div data-ui="container">
        <div data-ui="panel" data-tone="tint" className={styles.closing}>
          <div>
            <h2 id="closing-title" className="text-section">
              Start with one folder.
            </h2>
            <p>One command makes the app, with an agent and a test in it.</p>
          </div>
          <div className={styles.actions}>
            <Button
              href="/docs/getting-started"
              variant="accent"
              data-cta-id="framework_get_started_closing"
            >
              Get started
            </Button>
            <CopyCommand command={scaffoldTree.command} surface="framework" />
          </div>
        </div>
      </div>
    </section>
  )
}
