"use client"

import { useRef } from "react"
import { breakable } from "./breakable"
import { useDocsHeadings } from "./use-docs-headings"
import { useKeepCurrentInView } from "./use-keep-current-in-view"

export function DocsTOC() {
  const { headings, activeId } = useDocsHeadings()
  const navRef = useRef<HTMLElement>(null)
  useKeepCurrentInView(navRef, activeId)

  if (headings.length === 0) return null

  return (
    <nav ref={navRef} aria-label="On this page" className="hidden w-full xl:block">
      {/* As tall as the breadcrumb row beside it, so the two line up. */}
      <p className="mb-1 flex min-h-8 items-center px-3 text-small font-semibold text-ink">
        On this page
      </p>
      <ul>
        {headings.map((h) => (
          <li key={h.id}>
            <a
              href={`#${h.id}`}
              data-ui="nav-item"
              data-level={h.level}
              aria-current={activeId === h.id ? "location" : undefined}
              // One weight in both states: a bolder current entry could wrap to
              // another line and move the rest while the reader scrolls.
              className="font-normal"
            >
              {breakable(h.text)}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}
