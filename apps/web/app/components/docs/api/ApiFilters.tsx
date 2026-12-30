"use client"

import { useRef, useState } from "react"
import type { Entry, Listing } from "../../../../lib/api/model"
import { Icon } from "../../ui/Icon"
import { IntentLink } from "../IntentLink"

type SymbolRow = Pick<Listing, "name" | "kind" | "href" | "summary">
type Group = Pick<Entry, "href" | "importPath" | "audience" | "runtime" | "stability"> & {
  symbols: SymbolRow[]
}
interface Props {
  packages?: { name: string; purpose: string; version: string; href: string; audience: string }[]
  groups: Group[]
}

function SymbolRows({ symbols }: { symbols: SymbolRow[] }) {
  return symbols.map(({ href, name, kind, summary }) => (
    <IntentLink key={href} data-ui="api-result" href={href}>
      <span>
        <strong>{name}</strong>
        {summary && <span className="api-description">{summary}</span>}
      </span>
      <span className="api-tag ml-auto">{kind}</span>
      <Icon name="chevronRight" />
    </IntentLink>
  ))
}

export function ApiFilters({ packages, groups }: Props) {
  const [symbols, setSymbols] = useState(!packages)
  const [query, setQuery] = useState("")
  const [kind, setKind] = useState("")
  const [audience, setAudience] = useState("")
  const [expanded, setExpanded] = useState(false)
  const search = useRef<HTMLInputElement>(null)
  const kinds = [...new Set(groups.flatMap((g) => g.symbols.map((s) => s.kind)))].sort()
  const audiences = [...new Set([...groups, ...(packages ?? [])].map((g) => g.audience))].sort()
  const q = query.trim().toLowerCase()
  const matchesAudience = (item: { audience: string }) => !audience || item.audience === audience
  const cards =
    packages?.filter((p) => matchesAudience(p) && p.name.toLowerCase().includes(q)) ?? []
  const results = groups
    .filter(matchesAudience)
    .map((g) => ({
      ...g,
      symbols: g.symbols.filter(
        (s) => (!kind || s.kind === kind) && `${g.importPath} ${s.name}`.toLowerCase().includes(q),
      ),
    }))
    .filter((g) => g.symbols.length)
  const showSymbols = symbols || !!kind || (!!q && !cards.length)
  const count = showSymbols ? results.reduce((sum, g) => sum + g.symbols.length, 0) : cards.length
  const reset = () => {
    setQuery("")
    setKind("")
    setAudience("")
    setSymbols(!packages)
    search.current?.focus()
  }
  return (
    <div data-api-browser id="api-exports">
      <div className="api-controls">
        <label>
          <Icon name="search" />
          <input
            ref={search}
            type="search"
            aria-label="Search API"
            placeholder="Name or path…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          <Icon name="settings" /> Filters
        </button>
      </div>
      {expanded && (
        <div className="api-controls">
          <select aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">All kinds</option>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
          <select
            aria-label="Audience"
            value={audience}
            onChange={(e) => setAudience(e.target.value)}
          >
            <option value="">All audiences</option>
            {audiences.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="api-meta">
        <span role="status">
          {count} {showSymbols ? "symbol" : "package"}
          {count !== 1 && "s"}
        </span>
        {(query || kind || audience) && (
          <button type="button" className="underline" onClick={reset}>
            Reset
          </button>
        )}
        {packages ? (
          <div data-ui="segmented" className="ml-auto">
            <button
              type="button"
              aria-pressed={!showSymbols}
              onClick={() => {
                setSymbols(false)
                setKind("")
                if (!cards.length) setQuery("")
              }}
            >
              Packages
            </button>
            <button type="button" aria-pressed={showSymbols} onClick={() => setSymbols(true)}>
              Symbols
            </button>
          </div>
        ) : (
          <a className="ml-auto" href="/docs/api">
            All packages →
          </a>
        )}
      </div>
      {!count ? (
        <p>No matches. Try a different name or clear the filters.</p>
      ) : showSymbols ? (
        results.map((g) => {
          const limit = q || kind ? g.symbols.length : 10
          return (
            <section aria-label={g.importPath} key={g.href}>
              <div className="api-meta">
                <IntentLink href={g.href}>
                  <strong>{g.importPath}</strong>
                </IntentLink>
                <span>
                  {g.runtime} · {g.stability}
                </span>
              </div>
              <SymbolRows symbols={g.symbols.slice(0, limit)} />
              {g.symbols.length > limit && (
                <details>
                  <summary>
                    Show {g.symbols.length - limit} more exports from {g.importPath}
                  </summary>
                  <SymbolRows symbols={g.symbols.slice(limit)} />
                </details>
              )}
            </section>
          )
        })
      ) : (
        <div className="api-cards">
          {cards.map((p) => (
            <IntentLink key={p.href} href={p.href} data-ui="api-card">
              <span className="flex items-center gap-2">
                <Icon name="folder" />
                <strong>{p.name}</strong>
                <Icon name="arrowRight" className="ml-auto" />
              </span>
              <span className="api-description">{p.purpose}</span>
              <span className="api-meta">
                <span className="api-tag">{p.audience}</span>
                <span className="ml-auto">v{p.version}</span>
              </span>
            </IntentLink>
          ))}
        </div>
      )}
    </div>
  )
}
