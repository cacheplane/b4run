"use client"

import { useEffect, useRef } from "react"
import { breakable } from "../docs/breakable"
import { useDocsHeadings } from "../docs/use-docs-headings"

/** A post's sections, for the rail beside it: its H2s, with the one being read marked. */
export function PostContents() {
  const { headings, activeId } = useDocsHeadings()
  const navRef = useRef<HTMLElement>(null)

  const sections = headings.filter((h) => h.level === 2)
  // The heading being read may be an H3, which is not listed: mark the H2 it is under.
  const read = headings.slice(0, headings.findIndex((h) => h.id === activeId) + 1)
  const currentId = read.filter((h) => h.level === 2).at(-1)?.id

  // A long list scrolls in its own rail, as the docs outline does (DocsTOC.tsx):
  // keep the current section in view.
  useEffect(() => {
    const rail = navRef.current?.closest("[data-rail]")
    if (!rail) return
    if (!currentId) {
      rail.scrollTop = 0
      return
    }
    const current = navRef.current?.querySelector('[aria-current="location"]')
    if (!current) return
    const view = rail.getBoundingClientRect()
    const box = current.getBoundingClientRect()
    if (box.top < view.top || box.bottom > view.bottom)
      rail.scrollTop += box.top - view.top - view.height / 3
  }, [currentId])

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
