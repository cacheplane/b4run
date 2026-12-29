"use client"
import { type ReactNode, useState } from "react"
import { CodeHeaderRow, CopyButton, TabPill } from "../mdx/CodeBlock"
import { hangForHtml } from "./code-hang"
import demo from "./demo.module.css"
import type { DisplayCode } from "./types"

/**
 * A numbered source file on the marketing pages. Same frame, header and copy
 * button as the docs' code blocks (mdx/CodeBlock.tsx; ui.css `[data-code-frame]`);
 * this adds line numbers, one emphasised line and an optional fold.
 */
export function CodePanel({
  code,
  emphasis,
  badge,
}: {
  readonly code: DisplayCode
  readonly emphasis?: number
  /** A word about the file, after its name in the header. */
  readonly badge?: ReactNode
}) {
  const [expanded, setExpanded] = useState(false)
  const { fold } = code
  const highlight = (on: boolean) => (on ? { "data-highlighted-line": "" } : {})
  return (
    <section data-code-frame aria-label={code.label ?? code.path}>
      <CodeHeaderRow
        left={
          badge ? (
            <span className={demo.fileLabel}>
              <TabPill label={code.path} active />
              {badge}
            </span>
          ) : (
            <TabPill label={code.path} active />
          )
        }
        right={
          <>
            {fold ? (
              <button
                type="button"
                data-code-tab
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? "Hide instructions" : "Show instructions"}
              </button>
            ) : null}
            {code.url ? (
              <a href={code.url} target="_blank" rel="noopener noreferrer">
                {code.linkLabel ?? "Full source"}
              </a>
            ) : null}
            <CopyButton getText={() => code.raw} />
          </>
        }
      />
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users can scroll long source lines in this named code region. */}
      <pre tabIndex={0} {...(code.wrap ? { "data-wrap": "" } : {})}>
        <code>
          {code.lines.map((html, index) => {
            const line = index + code.firstLine
            if (fold && !expanded && line >= fold.start && line <= fold.end)
              return line === fold.start ? (
                <span
                  key={line}
                  data-line=""
                  {...highlight(
                    emphasis !== undefined && emphasis >= fold.start && emphasis <= fold.end,
                  )}
                  className="text-panel-dim"
                >
                  systemPrompt · instructions folded
                </span>
              ) : null
            return (
              <span key={line} data-line="numbered" {...highlight(line === emphasis)}>
                <span aria-hidden="true" data-line-number>
                  {line}
                </span>
                {/* biome-ignore lint/security/noDangerouslySetInnerHtml: Only server-produced Shiki tokens; highlightCode escapes all source text. */}
                <span data-hang={hangForHtml(html)} dangerouslySetInnerHTML={{ __html: html }} />
              </span>
            )
          })}
        </code>
      </pre>
    </section>
  )
}
