"use client"

import { usePathname } from "next/navigation"
import { useEffect, useRef, useState } from "react"
import { Icon } from "../ui/Icon"
import { MobileDocsNav } from "./MobileDocsNav"

/**
 * The docs navigation above the article, below 1024px, where the sidebar is
 * hidden. One tap from the top of any page to every other one. The links render
 * on opening: the sidebar already carries them in the server HTML.
 */
export function DocsMenu() {
  const pathname = usePathname()
  const detailsRef = useRef<HTMLDetailsElement>(null)
  const [open, setOpen] = useState(false)
  const close = () => {
    if (detailsRef.current) detailsRef.current.open = false
  }

  // The layout outlives the page: a new page starts with its menu closed.
  // biome-ignore lint/correctness/useExhaustiveDependencies: pathname is the trigger
  useEffect(close, [pathname])

  return (
    <details
      ref={detailsRef}
      data-docs-menu
      onToggle={(event) => setOpen(event.currentTarget.open)}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !detailsRef.current?.open) return
        close()
        detailsRef.current.querySelector("summary")?.focus()
      }}
      className="mb-2 rounded-menu bg-surface lg:hidden print:hidden"
    >
      <summary data-ui="nav-group" className="rounded-menu">
        Docs menu
        <Icon name="chevronRight" />
      </summary>
      {open ? (
        <div className="px-3 pt-2 pb-3">
          <MobileDocsNav pathname={pathname} onNavigate={close} />
        </div>
      ) : null}
    </details>
  )
}
