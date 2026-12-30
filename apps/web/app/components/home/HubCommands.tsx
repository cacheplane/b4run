"use client"

import { Fragment, useId, useState } from "react"
import { CopyStatus, useCopyFeedback } from "../copy-feedback"
import { CodeHeaderRow, TabPill } from "../mdx/CodeBlock"
import { onTabListKeyDown } from "../mdx/tablist"
import { Icon } from "../ui/Icon"
import styles from "./home.module.css"
import { HUB_SETUPS } from "./hub-setup"

type Setup = (typeof HUB_SETUPS)[number]

/** Reported as a CTA click, not as an install: installs are the Mac app and the framework. */
function CopyCommands({ label, commands, copyId }: Setup) {
  const { state, copy } = useCopyFeedback()
  const copied = state === "copied"
  return (
    <>
      <CopyStatus state={state} className="text-micro text-ink-muted" />
      <button
        type="button"
        onClick={() => void copy(commands.join("\n"))}
        aria-label={`Copy the ${label} commands`}
        data-cta-id={copyId}
        data-code-copy
        data-copied={copied}
      >
        <Icon name={copied ? "check" : "copy"} />
      </button>
    </>
  )
}

/** The two ways to start a hub. Both share one cell, so choosing one moves nothing. */
export function HubCommands() {
  const id = useId()
  const [active, setActive] = useState(0)
  const setup = HUB_SETUPS[active]
  return (
    <div data-code-frame className={styles.hubCommands}>
      <CodeHeaderRow
        left={
          <div
            role="tablist"
            aria-label="Ways to run a hub"
            data-code-tabs
            onKeyDown={(event) => onTabListKeyDown(event, active, setActive)}
          >
            {HUB_SETUPS.map(({ id: name, label }, index) => (
              <TabPill
                key={name}
                label={label}
                active={index === active}
                onClick={() => setActive(index)}
                id={`${id}-${name}-tab`}
                controls={`${id}-${name}`}
              />
            ))}
          </div>
        }
        // Per tab, so "Copied" never carries over to commands that were not.
        right={setup ? <CopyCommands key={setup.id} {...setup} /> : null}
      />
      <div className={styles.hubPanels}>
        {HUB_SETUPS.map(({ id: name, commands, before }, index) => (
          <div
            key={name}
            role="tabpanel"
            id={`${id}-${name}`}
            aria-labelledby={`${id}-${name}-tab`}
            data-active={index === active}
          >
            <pre>
              <code>
                {commands.map((line, position) => (
                  <Fragment key={line}>
                    {position > 0 ? "\n" : null}
                    <span data-line="">
                      {/* A flag keeps its dashes: "--email" never breaks after one. */}
                      {line.split(/(?= -)/).map((part) => {
                        const [, space = "", flag = "", rest = ""] =
                          /^( ?)(-\S+)?(.*)$/.exec(part) ?? []
                        return (
                          <Fragment key={part}>
                            {space}
                            {flag ? <span className={styles.flag}>{flag}</span> : null}
                            {rest}
                          </Fragment>
                        )
                      })}
                    </span>
                  </Fragment>
                ))}
              </code>
            </pre>
            <p>{before}</p>
          </div>
        ))}
      </div>
    </div>
  )
}
