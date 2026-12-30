"use client"

import { type ReactNode, useState } from "react"
import { track } from "../../lib/analytics/client"
import { SIGNAL_EVENTS } from "../../lib/analytics/events"
import styles from "../homepage/header.module.css"
import { Icon } from "../ui/Icon"
import { loadDocsSearchIndex } from "./docs-search-events"
import { type DocsSearchResult, filterDocsSearchResults } from "./docs-search-results"
import { IntentLink } from "./IntentLink"

export function MobileDocsSearch({
  children,
  onNavigate,
}: {
  children: ReactNode
  onNavigate: () => void
}) {
  const [query, setQuery] = useState("")
  const [index, setIndex] = useState<readonly DocsSearchResult[] | null>(null)
  const [failed, setFailed] = useState(false)
  const load = () => {
    setFailed(false)
    loadDocsSearchIndex().then(setIndex, () => setFailed(true))
  }
  const results = index && query.trim() ? filterDocsSearchResults(query, index) : []
  return (
    <>
      <div className={styles.searchBar}>
        <label className={styles.menuSearch}>
          <Icon name="search" />
          <input
            type="search"
            aria-label="Search docs and API"
            placeholder="Search docs and API"
            value={query}
            onFocus={() => {
              track(SIGNAL_EVENTS.docsSearchOpen)
              if (!index) load()
            }}
            onChange={(event) => {
              const scroller = event.currentTarget.closest("[data-docs-nav-scroller]")
              if (scroller) scroller.scrollTop = 0
              setQuery(event.target.value)
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape" && query) {
                event.preventDefault()
                setQuery("")
              }
            }}
          />
        </label>
      </div>
      {!query.trim() ? (
        children
      ) : failed ? (
        <button type="button" data-ui="nav-item" onClick={load}>
          Search unavailable. Try again
        </button>
      ) : (
        <div>
          <p role="status" className="text-small text-ink-muted">
            {index ? (results.length ? `${results.length} results` : "No results") : "Searching…"}
          </p>
          {results.map((hit) => (
            <IntentLink
              key={hit.href}
              href={hit.href}
              className={styles.menuResult}
              onClick={() => {
                track(SIGNAL_EVENTS.docsSearchResultClick)
                onNavigate()
              }}
            >
              <span>{hit.heading ? hit.title : hit.section}</span>
              {hit.heading?.text ?? hit.title}
            </IntentLink>
          ))}
        </div>
      )}
    </>
  )
}
