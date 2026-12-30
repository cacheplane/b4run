"use client"

import type { ReactNode } from "react"
import type { SignalSurface } from "../../lib/analytics/events"
import {
  CodeBody,
  CodeHeaderRow,
  CopyButton,
  TabPill,
  useCodeWrap,
  WrapButton,
} from "../mdx/CodeBlock"

/** The frame around a fixture's server-rendered lines: file name, wrap and copy. */
export function CodeFixturePanel({
  title,
  label,
  language,
  copyText,
  installSurface,
  wrapped = false,
  children,
}: {
  readonly title: string
  readonly label: string
  readonly language: string
  readonly copyText: string
  readonly installSurface?: SignalSurface
  /** Long lines wrap from the start, for a file wider than its column. */
  readonly wrapped?: boolean
  readonly children: ReactNode
}) {
  const wrap = useCodeWrap({ initial: wrapped })
  return (
    <section data-code-frame aria-label={label}>
      <CodeHeaderRow
        left={<TabPill label={title} active />}
        right={
          <>
            <WrapButton wrap={wrap} />
            <CopyButton
              getText={() => copyText}
              language={language}
              {...(installSurface ? { installSurface } : {})}
            />
          </>
        }
      />
      <CodeBody wrap={wrap}>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard users scroll long lines in this named region */}
        <pre tabIndex={0} data-language={language}>
          {children}
        </pre>
      </CodeBody>
    </section>
  )
}
