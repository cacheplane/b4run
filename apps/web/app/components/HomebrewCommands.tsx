"use client"

import { Fragment } from "react"
import { track } from "../lib/analytics/client"
import { SIGNAL_EVENTS } from "../lib/analytics/events"
import { CopyStatus, useCopyFeedback } from "./copy-feedback"
import { CodeHeaderRow, TabPill } from "./mdx/CodeBlock"
import { SurfaceGlow } from "./SurfaceGlow"
import { Icon } from "./ui/Icon"

const COMMANDS = [
  "brew tap cacheplane/tap",
  "brew trust --cask cacheplane/tap/agent-workspace",
  "brew install --cask cacheplane/tap/agent-workspace",
] as const

export function HomebrewCommands({ surface }: { readonly surface: "home" | "app" }) {
  const { state, copy } = useCopyFeedback()
  const copied = state === "copied"
  return (
    <>
      <div className="relative">
        <div data-code-frame>
          <CodeHeaderRow
            left={<TabPill label="bash" active />}
            right={
              <>
                <CopyStatus state={state} className="text-micro text-ink-muted" />
                <button
                  type="button"
                  onClick={async () => {
                    track(SIGNAL_EVENTS.siteInstallCommandCopyClick, { surface })
                    if (await copy(COMMANDS.join("\n")))
                      track(SIGNAL_EVENTS.siteInstallCommandCopied, { surface })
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
        {surface === "home" && <SurfaceGlow surface="homebrew" />}
      </div>
      <p className="mt-4 text-small text-ink-muted">
        The second line trusts this one cask. Skip it if your version of Homebrew does not have the
        command.
      </p>
    </>
  )
}
