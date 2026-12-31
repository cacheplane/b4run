"use client"

import { useEffect, useRef } from "react"
import { Icon } from "../ui/Icon"
import { docsArea } from "./doc-sections"
import styles from "./docs-sidebar.module.css"
import { IntentLink } from "./IntentLink"
import { APP_DOCS_PAGES, DOCS_NAV, type DocsNavSection, sidebarLabel } from "./nav"

/** The nav row for this page: its own, or the API index for a package page. */
function currentFor(href: string, pathname: string): "page" | "true" | undefined {
  if (href === pathname) return "page"
  return href === "/docs/api" && pathname.startsWith("/docs/api/") ? "true" : undefined
}

export interface DocsNavSectionGroup {
  readonly label: string
  readonly sections: readonly DocsNavSection[]
}

type Props = { readonly pathname: string } & (
  | { variant: "sidebar"; groups?: never; onNavigate?: never }
  | { variant: "menu"; groups: readonly DocsNavSectionGroup[]; onNavigate: () => void }
)

const workspaceLabels: Record<string, string> = {
  "/docs/app": "Overview",
  "/docs/app/iphone": "iPhone",
  "/docs/app/accounts-and-data": "Accounts, privacy & sync",
  "/docs/app/b4-agents": "B4 agents",
}

/** Scroll `item` into the middle third of its scrolling ancestor, if it is out of view. */
function revealInScroller(item: HTMLElement) {
  const scroller = item.closest<HTMLElement>("[data-docs-nav-scroller]")
  if (!scroller) return
  const view = scroller.getBoundingClientRect()
  const box = item.getBoundingClientRect()
  const search = scroller.querySelector("[data-sidebar-search]")
  const top = search?.getBoundingClientRect().bottom ?? view.top
  if (box.top >= top && box.bottom <= view.bottom) return
  scroller.scrollTop += box.top - Math.max(top, view.top + view.height / 3)
}

/**
 * Workspace pages are direct sidebar links. Native disclosures open the
 * current page's section and remain usable without JavaScript.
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
  const areas = groups ?? (area === "app" ? [] : [{ label: "Framework", sections: DOCS_NAV }])
  const currentForPage = (href: string) =>
    variant === "menu" ? (href === pathname ? "page" : undefined) : currentFor(href, pathname)
  return (
    <nav
      ref={navRef}
      aria-label="Documentation"
      className={variant === "menu" ? "mt-4 space-y-1" : styles.navigation}
    >
      {variant === "sidebar" && area !== "framework" && (
        <div>
          {!area && (
            <p className={styles.heading}>
              <Icon name="window" />
              Workspace
            </p>
          )}
          <ul>
            {APP_DOCS_PAGES.map(({ href, label }) => (
              <li key={href}>
                <IntentLink
                  href={href}
                  aria-current={currentForPage(href)}
                  data-docs-nav-item=""
                  data-ui="nav-item"
                >
                  {workspaceLabels[href] ?? label}
                </IntentLink>
              </li>
            ))}
          </ul>
        </div>
      )}
      {areas.map(({ label, sections }) => (
        <div key={label} className={variant === "menu" ? "space-y-1" : styles.framework}>
          {variant === "menu" ? (
            <p className="px-3 pt-4 text-small text-ink-muted">{label}</p>
          ) : (
            !area && (
              <p className={styles.heading}>
                <Icon name="code" />
                {label}
              </p>
            )
          )}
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
