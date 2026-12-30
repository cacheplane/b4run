"use client"

import { useEffect, useRef } from "react"
import { Icon } from "../ui/Icon"
import { DOCS_AREAS, docsArea } from "./doc-sections"
import { IntentLink } from "./IntentLink"
import { type DocsNavSection, navFor, sidebarLabel } from "./nav"

/** The nav row for this page: its own, or the API index for a package page. */
function currentFor(href: string, pathname: string): "page" | "true" | undefined {
  if (href === pathname) return "page"
  return href === "/docs/api" && pathname.startsWith("/docs/api/") ? "true" : undefined
}

export interface DocsNavSectionGroup {
  readonly label: string
  readonly sections: readonly DocsNavSection[]
}

interface Props {
  readonly groups?: readonly DocsNavSectionGroup[]
  readonly pathname: string
  /** `sidebar`: the sticky rail; `menu`: the mobile menu sheet. Rows are sized in ui.css. */
  readonly variant: "sidebar" | "menu"
  readonly onNavigate?: () => void
}

/** Scroll `item` into the middle third of its scrolling ancestor, if it is out of view. */
function revealInScroller(item: HTMLElement) {
  const scroller = item.closest<HTMLElement>("[data-docs-nav-scroller]")
  if (!scroller) return
  const view = scroller.getBoundingClientRect()
  const box = item.getBoundingClientRect()
  if (box.top >= view.top && box.bottom <= view.bottom) return
  scroller.scrollTop += box.top - view.top - view.height / 3
}

/**
 * The documentation nav as native disclosures, one per section, with only the
 * current page's section open. Native `<details>` works without JavaScript.
 */
export function DocsNavGroups({ pathname, variant, onNavigate, groups }: Props) {
  const navRef = useRef<HTMLElement>(null)

  // On load and after each navigation, make sure the current page's group is
  // open (the reader may have collapsed it) and its link is in view.
  // biome-ignore lint/correctness/useExhaustiveDependencies: pathname is the trigger; the DOM is read inside
  useEffect(() => {
    const current = navRef.current?.querySelector<HTMLElement>("[aria-current]")
    if (!current) return
    const group = current.closest("details")
    if (group && !group.open) group.open = true
    if (variant === "sidebar") return revealInScroller(current)
    // The parent dialog opens in an effect. Wait for its first layout.
    const frame = requestAnimationFrame(() => revealInScroller(current))
    return () => cancelAnimationFrame(frame)
  }, [pathname, variant])

  const area = docsArea(pathname)
  const areas =
    groups ??
    DOCS_AREAS.filter(({ id }) => area === null || id === area).map(({ id, label }) => ({
      label,
      sections: navFor(id),
    }))
  const currentForPage = (href: string) =>
    variant === "menu" ? (href === pathname ? "page" : undefined) : currentFor(href, pathname)
  return (
    <nav ref={navRef} aria-label="Documentation" className="mt-4 space-y-1">
      {areas.map(({ label, sections }) => (
        <div key={label} className="space-y-1">
          {area && !groups ? null : <p className="px-3 pt-4 text-small text-ink-muted">{label}</p>}
          {sections.map((section) => {
            const activeSection = section.items.some((item) => currentForPage(item.href))
            return (
              <details key={section.label} open={activeSection}>
                <summary data-ui="nav-group">
                  <span>{section.label}</span>
                  {variant === "menu" ? (
                    <span aria-hidden="true" data-topic-toggle="" />
                  ) : (
                    <Icon name="chevronRight" />
                  )}
                </summary>
                <ul className="mb-4">
                  {section.items.map((item) => {
                    const current = currentForPage(item.href)
                    return (
                      <li key={item.href}>
                        <IntentLink
                          href={item.href}
                          {...(onNavigate ? { onClick: onNavigate } : {})}
                          {...(current ? { "aria-current": current } : {})}
                          {...(variant === "sidebar" ? { "data-docs-nav-item": "" } : {})}
                          data-ui="nav-item"
                        >
                          {item.label.startsWith("@") ? item.label : sidebarLabel(item.label)}
                        </IntentLink>
                      </li>
                    )
                  })}
                </ul>
              </details>
            )
          })}
        </div>
      ))}
    </nav>
  )
}
