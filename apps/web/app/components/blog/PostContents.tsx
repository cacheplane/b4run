"use client"

import { useRef } from "react"
import { breakable } from "../docs/breakable"
import { useDocsHeadings } from "../docs/use-docs-headings"
import { useKeepCurrentInView } from "../docs/use-keep-current-in-view"

/** A post's sections, for the rail beside it: its H2s, with the one being read marked. */
export function PostContents() {
  const { headings, activeId } = useDocsHeadings()
  const navRef = useRef<HTMLElement>(null)

  const sections = headings.filter((h) => h.level === 2)
  // The heading being read may be an H3, which is not listed: mark the H2 it is under.
  const read = headings.slice(0, headings.findIndex((h) => h.id === activeId) + 1)
  const currentId = read.filter((h) => h.level === 2).at(-1)?.id ?? null
  useKeepCurrentInView(navRef, currentId)

  if (sections.length === 0) return null

  return (
    <nav ref={navRef} aria-label="In this article">
      <p className="mb-1 flex min-h-8 items-center px-3 text-small font-semibold text-ink">
        In this article
      </p>
      <ul>
        {sections.map((h) => (
          <li key={h.id}>
            <a
              href={`#${h.id}`}
              data-ui="nav-item"
              aria-current={currentId === h.id ? "location" : undefined}
            >
              {breakable(h.text)}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}
