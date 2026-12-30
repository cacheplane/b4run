"use client"

import { useEffect, useRef, useState } from "react"
import type { Entry, Listing } from "../../../../lib/api/model"
import { Icon } from "../../ui/Icon"
import type { ApiReferencePage } from "../api-reference-pages"
import { IntentLink } from "../IntentLink"
import { GENERATED_ROUTES_ENTRY, ORDERED_API_PAGES } from "./api-groups"

type Branch = Pick<Entry, "href" | "importPath"> & {
  symbols: Pick<Listing, "name" | "kind" | "href">[]
}
type Props = { pathname: string; onNavigate?: () => void }

function PackageBranch({ page, pathname, onNavigate }: Props & { page: ApiReferencePage }) {
  const { href, label } = page
  const active = pathname === href || pathname.startsWith(`${href}/`)
  const [open, setOpen] = useState(active)
  const [entries, setEntries] = useState<Branch[]>()
  const [failed, setFailed] = useState(false)
  const tree = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    if (!open || entries) return
    const controller = new AbortController()
    fetch(href.replace("/docs/api/", "/api/reference/"), { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error()
        return response.json()
      })
      .then(setEntries)
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true)
      })
    return () => controller.abort()
  }, [href, open, entries])

  useEffect(() => {
    if (!active || !entries) return
    const current = tree.current?.querySelector("[aria-current]")
    const scroller = current?.closest("[data-docs-nav-scroller]")
    if (current && scroller) {
      const offset = current.getBoundingClientRect().top - scroller.getBoundingClientRect().top
      if (offset < 0 || offset > scroller.clientHeight - current.clientHeight)
        scroller.scrollTop += offset - scroller.clientHeight / 3
    }
  }, [active, entries])

  const linkProps = (url: string) => ({
    href: url,
    ...(onNavigate ? { onClick: onNavigate } : {}),
    ...(url === pathname ? { "aria-current": "page" as const } : {}),
  })
  if (href === GENERATED_ROUTES_ENTRY.href)
    return (
      <IntentLink data-ui="nav-item" {...linkProps(href)}>
        {label}
      </IntentLink>
    )
  return (
    <details ref={tree} open={active} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary data-ui="nav-group">
        <span>{label}</span>
        <Icon name="chevronRight" />
      </summary>
      <div className="api-branch">
        <IntentLink data-ui="nav-item" {...linkProps(href)}>
          Overview
        </IntentLink>
        {failed && !entries && <span>Open the overview to browse exports.</span>}
        {entries?.map((entry) => {
          const selected =
            pathname === entry.href ||
            (pathname.startsWith(`${entry.href}/`) &&
              (href !== entry.href || !pathname.startsWith(`${href}/~/`)))
          return (
            <details key={entry.href} open={selected}>
              <summary data-ui="nav-group">
                <span>{entry.importPath === label ? "Exports" : entry.importPath}</span>
                <Icon name="chevronRight" />
              </summary>
              {entry.href !== href && (
                <IntentLink data-ui="nav-item" {...linkProps(entry.href)}>
                  Overview
                </IntentLink>
              )}
              {entry.symbols.map((s) => (
                <IntentLink data-ui="nav-item" key={s.href} {...linkProps(s.href)}>
                  <small aria-hidden="true">
                    {s.kind.toLowerCase() === "function" ? "ƒ" : s.kind[0]?.toUpperCase()}
                  </small>
                  <span>{s.name}</span>
                </IntentLink>
              ))}
            </details>
          )
        })}
      </div>
    </details>
  )
}

export function ApiNavigation(props: Props) {
  const { pathname, onNavigate } = props
  const events = onNavigate ? { onClick: onNavigate } : {}
  return (
    <nav data-api-tree aria-label="Documentation" className="mt-4">
      <IntentLink href="/docs/getting-started" data-ui="nav-item" {...events}>
        <Icon name="arrowLeft" /> Guides
      </IntentLink>
      <IntentLink
        href="/docs/api"
        data-ui="nav-item"
        aria-current={pathname === "/docs/api" ? "page" : undefined}
        {...events}
      >
        <Icon name="folder" /> API Reference
      </IntentLink>
      <p className="px-3 pt-4 pb-2 font-semibold text-small">API packages</p>
      {ORDERED_API_PAGES.map((page) => (
        <PackageBranch key={page.href} {...props} page={page} />
      ))}
    </nav>
  )
}
