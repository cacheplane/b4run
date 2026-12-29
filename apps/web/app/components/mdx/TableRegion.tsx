"use client"

import { type ReactNode, useEffect, useRef, useState } from "react"
import { headingBefore } from "./section-name"
import { useScrollEdges } from "./use-scroll-edges"

/**
 * A focusable region, so keyboard users can scroll a wide table (axe
 * scrollable-region-focusable). Named by its columns, then by the heading
 * above it once the page has hydrated; a second table under the same heading
 * is numbered, so no two regions share a name.
 */
export function TableRegion({
  columns,
  children,
}: {
  readonly columns: readonly string[]
  readonly children: ReactNode
}) {
  const ref = useRef<HTMLElement>(null)
  const [section, setSection] = useState("")
  const edges = useScrollEdges(ref)
  useEffect(() => {
    const region = ref.current
    if (!region) return
    const heading = headingBefore(region)
    const text = heading?.textContent?.trim()
    if (!text) return
    const siblings = [...document.querySelectorAll("[data-prose-table]")].filter(
      (table) => headingBefore(table) === heading,
    )
    const position = siblings.indexOf(region) + 1
    setSection(siblings.length > 1 ? `${text}, ${position} of ${siblings.length}` : text)
  }, [])
  const label = section || columns.filter(Boolean).join(", ")
  return (
    <section
      ref={ref}
      data-prose-table
      data-scroll-edges={edges}
      aria-label={label ? `Table: ${label}` : "Table"}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must take focus to scroll by keyboard
      tabIndex={0}
      className="my-6"
    >
      {children}
    </section>
  )
}
