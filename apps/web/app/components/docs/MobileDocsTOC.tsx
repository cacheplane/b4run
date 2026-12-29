"use client"

import { useRef } from "react"
import { Icon } from "../ui/Icon"
import { breakable } from "./breakable"
import { useDocsHeadings } from "./use-docs-headings"

/**
 * "On this page" for viewports below xl, where the right-rail TOC is hidden.
 * A native disclosure near the top of the article; picking a heading closes it.
 */
export function MobileDocsTOC() {
  const { headings } = useDocsHeadings()
  const detailsRef = useRef<HTMLDetailsElement>(null)

  if (headings.length === 0) return null

  return (
    <details
      ref={detailsRef}
      data-mobile-docs-toc
      className="xl:hidden mb-8 rounded-menu bg-surface"
    >
      <summary data-ui="nav-group">
        On this page
        <Icon name="chevronRight" />
      </summary>
      <nav aria-label="On this page" className="pb-2">
        <ul>
          {headings.map((h) => (
            <li key={h.id}>
              <a
                href={`#${h.id}`}
                onClick={() => {
                  if (detailsRef.current) detailsRef.current.open = false
                }}
                data-ui="nav-item"
                data-level={h.level}
              >
                {breakable(h.text)}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </details>
  )
}
