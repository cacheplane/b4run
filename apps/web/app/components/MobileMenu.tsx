"use client"

import { usePathname } from "next/navigation"
import { type ReactNode, useEffect, useId, useRef, useState } from "react"
import { BrandLogo } from "./BrandLogo"
import { isTypingTarget } from "./docs/docs-search-events"
import { MobileDocsNav } from "./docs/MobileDocsNav"
import { MobileDocsSearch } from "./docs/MobileDocsSearch"
import styles from "./homepage/header.module.css"
import { NavPanel } from "./NavPanel"
import { DOWNLOAD_PATH, NAV_PANELS, REPOSITORY_URL } from "./site-links"
import { Button } from "./ui/Button"
import { CopyCommand } from "./ui/CopyCommand"
import { Icon } from "./ui/Icon"
import { SiteLink } from "./ui/SiteLink"
import { useDialogViewport } from "./use-dialog-viewport"

function initialTab(pathname: string) {
  return (
    NAV_PANELS.find(({ path }) => pathname === path || pathname.startsWith(`${path}/`))?.path ??
    "/app"
  )
}

export function MobileMenu({ count }: { count?: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false)
  const pathname = usePathname()
  const defaultTab = initialTab(pathname)
  const [selected, setSelected] = useState(defaultTab)
  const close = () => setIsOpen(false)
  const tabs = useRef<HTMLDivElement>(null)

  const triggerRef = useRef<HTMLButtonElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const menuId = useId()

  function focusSearch(event: React.KeyboardEvent<HTMLDialogElement>) {
    if (event.altKey || event.defaultPrevented) return
    const command = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k"
    if (!command && (event.key !== "/" || isTypingTarget(event.target))) return
    event.preventDefault()
    setSelected("/docs")
    requestAnimationFrame(() =>
      dialogRef.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus(),
    )
  }

  function moveTab(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    const length = NAV_PANELS.length
    const next = {
      ArrowLeft: (index + length - 1) % length,
      ArrowRight: (index + 1) % length,
      Home: 0,
      End: length - 1,
    }[event.key]
    if (typeof next !== "number") return
    event.preventDefault()
    const tab = tabs.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]
    tab?.focus()
    tab?.click()
  }

  // Native modal dialogs remove their closed content from sequential focus
  // and make the rest of the page inert while open.
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    if (isOpen && !dialog.open) dialog.showModal()
    if (!isOpen && dialog.open) dialog.close()
  }, [isOpen])

  useDialogViewport(dialogRef, isOpen)

  // Do not leave an active modal hidden by the lg:hidden breakpoint.
  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 64rem)")
    const closeAtDesktop = (event: MediaQueryListEvent) => {
      if (event.matches) setIsOpen(false)
    }

    if (desktop.matches) setIsOpen(false)
    desktop.addEventListener("change", closeAtDesktop)
    return () => desktop.removeEventListener("change", closeAtDesktop)
  }, [])

  // Body scroll lock + focus management
  useEffect(() => {
    if (isOpen) {
      const previous = document.body.style.overflow
      document.body.style.overflow = "hidden"
      // Focus the close button on open
      const closeBtn = closeRef.current
      const t = window.setTimeout(() => closeBtn?.focus(), 0)
      return () => {
        window.clearTimeout(t)
        document.body.style.overflow = previous
        // Return focus to the trigger
        triggerRef.current?.focus()
      }
    }
  }, [isOpen])

  // Close on route change
  // biome-ignore lint/correctness/useExhaustiveDependencies: pathname is the trigger; isOpen is managed internally
  useEffect(() => {
    setIsOpen(false)
  }, [pathname])

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          setSelected(defaultTab)
          setIsOpen(true)
        }}
        aria-label="Open menu"
        aria-expanded={isOpen}
        aria-controls={menuId}
        data-ui="icon-button"
      >
        <Icon name="menu" size="md" />
      </button>

      <dialog
        ref={dialogRef}
        id={menuId}
        aria-label="Site menu"
        onKeyDown={focusSearch}
        onCancel={(event) => {
          event.preventDefault()
          setIsOpen(false)
        }}
        onClose={() => setIsOpen(false)}
        data-signal-surface="mobile_nav"
        className="lg:hidden fixed inset-0 z-50 m-0 h-dvh max-h-none w-full max-w-none border-0 bg-page p-0"
      >
        <div className={styles.sheet}>
          {/* Header strip: same bar as the site header, so × replaces ☰ in place */}
          <div data-ui="container" className={`${styles.bar} ${styles.menuBar}`}>
            <BrandLogo variant="dark" onClick={close} />
            <button
              ref={closeRef}
              type="button"
              onClick={close}
              aria-label="Close menu"
              data-ui="icon-button"
            >
              <Icon name="close" size="md" />
            </button>
          </div>

          <div data-ui="container">
            <div ref={tabs} role="tablist" aria-label="Site sections" className={styles.tabs}>
              {NAV_PANELS.map(({ path, label }, index) => (
                <button
                  type="button"
                  role="tab"
                  key={path}
                  id={`${menuId}-tab-${index}`}
                  aria-controls={`${menuId}-panel-${index}`}
                  aria-selected={path === selected}
                  tabIndex={path === selected ? 0 : -1}
                  onClick={() => setSelected(path)}
                  onKeyDown={(event) => moveTab(event, index)}
                >
                  {path === "/app" ? "Workspace" : label}
                </button>
              ))}
            </div>
          </div>
          <div className={styles.scroll} key={selected} data-docs-nav-scroller="">
            <div data-ui="container">
              {NAV_PANELS.map((panel, index) => (
                <div
                  key={panel.path}
                  role="tabpanel"
                  id={`${menuId}-panel-${index}`}
                  aria-labelledby={`${menuId}-tab-${index}`}
                  hidden={selected !== panel.path}
                >
                  {selected === panel.path &&
                    (panel.path === "/docs" ? (
                      isOpen && (
                        <MobileDocsSearch onNavigate={close}>
                          <MobileDocsNav pathname={pathname} onNavigate={close} />
                          <SiteLink
                            className={styles.panelFooter}
                            href={panel.footer.href}
                            onClick={close}
                            data-cta-id={panel.footer.cta}
                          >
                            {panel.footer.label}
                            <Icon name="arrowRight" />
                          </SiteLink>
                        </MobileDocsSearch>
                      )
                    ) : (
                      <NavPanel panel={panel} onNavigate={close} />
                    ))}
                  {panel.path === "/framework" && (
                    <CopyCommand
                      command="npm create b4-app@latest my-agent"
                      surface="mobile_nav"
                      className={styles.menuCommand ?? ""}
                    />
                  )}
                </div>
              ))}
              <div className={styles.utilities}>
                <SiteLink href="/blog" data-cta-id="header_blog" onClick={close}>
                  Blog
                </SiteLink>
                <SiteLink
                  href={REPOSITORY_URL}
                  data-cta-id="header_github"
                  data-no-arrow
                  onClick={close}
                >
                  GitHub {count}
                </SiteLink>
              </div>
            </div>
          </div>
          <div className={styles.menuActions}>
            <div data-ui="container">
              <Button
                href={DOWNLOAD_PATH}
                variant="accent"
                data-cta-id="header_download"
                onClick={close}
              >
                <Icon name="download" />
                Download
              </Button>
            </div>
          </div>
        </div>
      </dialog>
    </>
  )
}
