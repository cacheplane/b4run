"use client"

import { useEffect, useRef, useState } from "react"
import { Icon } from "../ui/Icon"
import { breakable } from "./breakable"
import { useDocsHeadings } from "./use-docs-headings"

/**
 * "On this page" for viewports below xl, where the right-rail TOC is hidden.
 * A native disclosure near the top of the article; picking a heading closes it.
 * A blog post passes `maxLevel={2}`, to list its sections only.
 */
export function MobileDocsTOC({ maxLevel = 3 }: { readonly maxLevel?: 2 | 3 }) {
  const headings = useDocsHeadings().headings.filter((h) => h.level <= maxLevel)
  const detailsRef = useRef<HTMLDetailsElement>(null)
  // Rendered on the server so the title below does not jump when the outline
  // is read after hydration; a page with no headings drops it once known.
  const [collected, setCollected] = useState(false)
  useEffect(() => setCollected(true), [])

  if (collected && headings.length === 0) return null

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
