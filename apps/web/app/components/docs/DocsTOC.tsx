"use client"

import { useEffect, useRef } from "react"
import { breakable } from "./breakable"
import { useDocsHeadings } from "./use-docs-headings"

export function DocsTOC() {
  const { headings, activeId } = useDocsHeadings()
  const navRef = useRef<HTMLElement>(null)

  // A long outline scrolls in its own rail (an aside in the docs, a div beside
  // a blog post): keep the current section in view.
  useEffect(() => {
    const rail = navRef.current?.closest("[data-rail]")
    if (!rail) return
    // Above the first section nothing is current: show the outline from its top.
    if (!activeId) {
      rail.scrollTop = 0
      return
    }
    const current = navRef.current?.querySelector('[aria-current="location"]')
    if (!current) return
    const view = rail.getBoundingClientRect()
    const box = current.getBoundingClientRect()
    if (box.top < view.top || box.bottom > view.bottom)
      rail.scrollTop += box.top - view.top - view.height / 3
  }, [activeId])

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
