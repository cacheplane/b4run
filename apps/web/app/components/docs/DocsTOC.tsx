"use client"

import { useDocsHeadings } from "./use-docs-headings"

export function DocsTOC() {
  const { headings, activeId } = useDocsHeadings()

  if (headings.length === 0) return null

  return (
    <nav aria-label="On this page" className="hidden w-full text-small xl:block">
      <p className="mb-2 px-3 font-semibold text-ink">On this page</p>
      <ul>
        {headings.map((h) => (
          <li key={h.id}>
            <a
              href={`#${h.id}`}
              data-ui="nav-item"
              aria-current={activeId === h.id ? "location" : undefined}
              className="py-1.5 pr-3 leading-snug [overflow-wrap:anywhere]"
              style={{ paddingLeft: h.level === 3 ? 24 : 12 }}
            >
              {h.text}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}
