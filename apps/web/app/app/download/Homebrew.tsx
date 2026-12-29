"use client"

import { Fragment } from "react"
import { CopyStatus, useCopyFeedback } from "../../components/copy-feedback"
import { CodeHeaderRow, TabPill } from "../../components/mdx/CodeBlock"
import { Icon } from "../../components/ui/Icon"
import { track } from "../../lib/analytics/client"
import { SIGNAL_EVENTS } from "../../lib/analytics/events"
import styles from "./download.module.css"

const COMMANDS = [
  "brew tap cacheplane/tap",
  "brew trust --cask cacheplane/tap/agent-workspace",
  "brew install --cask cacheplane/tap/agent-workspace",
] as const

/**
 * The other way to install. The site's code frame, with its own copy button: a
 * copy here is an install signal for the download surface, not a docs code copy.
 */
export function Homebrew() {
  const { state, copy } = useCopyFeedback()
  const copied = state === "copied"
  return (
    <div data-ui="panel" className={styles.brew}>
      {/* The other way to do what the button does, so a label and not a section heading. */}
      <p className={styles.brewTitle}>Or use Homebrew</p>
      <div data-code-frame>
        <CodeHeaderRow
          left={<TabPill label="bash" active />}
          right={
            <>
              <CopyStatus state={state} className="text-micro text-ink-muted" />
              <button
                type="button"
                onClick={() => {
                  void copy(COMMANDS.join("\n"))
                  track(SIGNAL_EVENTS.siteInstallCommandCopied, {
                    surface: "download",
                  })
                }}
                aria-label="Copy the Homebrew commands"
                data-code-copy
                data-copied={copied}
              >
                <Icon name={copied ? "check" : "copy"} />
              </button>
            </>
          }
        />
        {/* biome-ignore-start lint/a11y/noNoninteractiveTabindex: keyboard users scroll the long commands in this named region. */}
        {/* biome-ignore-start lint/a11y/useSemanticElements: a section cannot replace the pre that scrolls. */}
        <pre tabIndex={0} role="region" aria-label="Homebrew commands">
          <code>
            {COMMANDS.map((line, index) => (
              <Fragment key={line}>
                {index > 0 ? "\n" : null}
                <span data-line="">{line}</span>
              </Fragment>
            ))}
          </code>
        </pre>
        {/* biome-ignore-end lint/a11y/useSemanticElements: end of the pre. */}
        {/* biome-ignore-end lint/a11y/noNoninteractiveTabindex: end of the pre. */}
      </div>
      <p className={styles.note}>
        The second line trusts this one cask. Skip it if your version of Homebrew does not have the
        command.
      </p>
    </div>
  )
}
