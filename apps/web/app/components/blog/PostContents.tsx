"use client"

import { useRef } from "react"
import { breakable } from "../docs/breakable"
import { useDocsHeadings } from "../docs/use-docs-headings"
import { useKeepCurrentInView } from "../docs/use-keep-current-in-view"
import type { PostSection } from "./post-index"

/**
 * A post's sections, for the rail beside it. The list is in the server's HTML;
 * once hydrated, it marks the section being read.
 */
export function PostContents({ sections }: { readonly sections: readonly PostSection[] }) {
  const { headings, activeId } = useDocsHeadings()
  const navRef = useRef<HTMLElement>(null)

  // The heading being read may be an H3, which is not listed: mark the H2 it is under.
  const read = headings.slice(0, headings.findIndex((h) => h.id === activeId) + 1)
  const currentId = read.filter((h) => h.level === 2).at(-1)?.id ?? null
  useKeepCurrentInView(navRef, currentId)

  return (
    <nav ref={navRef} aria-label="In this article">
      <p className="mb-1 flex min-h-8 items-center px-3 text-small font-semibold text-ink">
        In this article
      </p>
      <ul>
        {sections.map(({ id, text }) => (
          <li key={id}>
            <a
              href={`#${id}`}
              data-ui="nav-item"
              aria-current={currentId === id ? "location" : undefined}
            >
              {breakable(text)}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}
