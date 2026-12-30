"use client"

import { usePathname } from "next/navigation"
import { type ReactNode, useEffect, useId, useRef, useState } from "react"
import { BrandLogo } from "./BrandLogo"
import { MobileDocsNav } from "./docs/MobileDocsNav"
import styles from "./homepage/header.module.css"
import { NavPanel } from "./NavPanel"
import { DOWNLOAD_PATH, NAV_PANELS, type NavPanelData } from "./site-links"
import { Button } from "./ui/Button"
import { CopyCommand } from "./ui/CopyCommand"
import { Icon } from "./ui/Icon"
import { SiteLink } from "./ui/SiteLink"

/**
 * Full-screen mobile menu. Visible only below the lg breakpoint.
 *
 * Trigger: hamburger button in the header.
 * Overlay: a full-viewport sheet with the header's links, the Download
 *          button and the framework's scaffold command. On a docs page the
 *          documentation nav comes first.
 * Close: × button, Esc, or tapping any link.
 */
export function MobileMenu({ count }: { count?: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false)
  const [panel, setPanel] = useState<NavPanelData | null>(null)
  const back = useRef<HTMLButtonElement>(null)
  const previous = useRef<HTMLButtonElement | null>(null)
  useEffect(() => {
    if (!isOpen) {
      setPanel(null)
      previous.current = null
    } else if (panel) back.current?.focus()
    else previous.current?.focus()
  }, [panel, isOpen])
  const pathname = usePathname()

  const triggerRef = useRef<HTMLButtonElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const menuId = useId()

  const isDocsPage = pathname.startsWith("/docs")

  // Native modal dialogs remove their closed content from sequential focus
  // and make the rest of the page inert while open.
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    if (isOpen && !dialog.open) dialog.showModal()
    if (!isOpen && dialog.open) dialog.close()
  }, [isOpen])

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
        onClick={() => setIsOpen(true)}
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
        onCancel={(event) => {
          event.preventDefault()
          setIsOpen(false)
        }}
        onClose={() => setIsOpen(false)}
        data-signal-surface="mobile_nav"
        className="lg:hidden fixed inset-0 z-50 m-0 h-dvh max-h-none w-full max-w-none border-0 bg-page p-0"
      >
        <div className="h-full overflow-y-auto overscroll-contain">
          {/* Header strip: same bar as the site header, so × replaces ☰ in place */}
          <div data-ui="container" className={`${styles.bar} ${styles.menuBar}`}>
            <BrandLogo variant="dark" onClick={() => setIsOpen(false)} />
            <button
              ref={closeRef}
              type="button"
              onClick={() => setIsOpen(false)}
              aria-label="Close menu"
              data-ui="icon-button"
            >
              <Icon name="close" size="md" />
            </button>
          </div>

          {panel && (
            <div data-ui="container">
              <button
                type="button"
                ref={back}
                className={styles.menuLink}
                onClick={() => setPanel(null)}
              >
                <Icon name="arrowLeft" />
                Back
              </button>
              <h2 className="mt-4 text-h3">{panel.label}</h2>
              <NavPanel panel={panel} onNavigate={() => setIsOpen(false)} />
            </div>
          )}
          <div
            hidden={!!panel}
            data-ui="container"
            className={isDocsPage ? "pt-6 pb-10" : "pt-2 pb-10"}
          >
            {/* Someone opening the menu in the docs usually wants another docs page. */}
            {isDocsPage && (
              <>
                <h2 className="mb-3 text-h3">Documentation</h2>
                <MobileDocsNav pathname={pathname} onNavigate={() => setIsOpen(false)} />
              </>
            )}
            <div {...(isDocsPage ? { className: styles.menuSite } : {})}>
              {isDocsPage && <h2 className="mb-1 text-h3">B4.run</h2>}
              <ul>
                {NAV_PANELS.map((item) => (
                  <li key={item.path}>
                    <button
                      className={styles.menuLink}
                      type="button"
                      onClick={(event) => {
                        previous.current = event.currentTarget
                        setPanel(item)
                        dialogRef.current?.firstElementChild?.scrollTo(0, 0)
                      }}
                    >
                      {item.label}
                      <Icon name="chevronRight" className="ml-auto" />
                    </button>
                  </li>
                ))}
                <li>
                  <SiteLink
                    className={styles.menuLink}
                    href="/blog"
                    data-cta-id="header_blog"
                    onClick={() => setIsOpen(false)}
                  >
                    Blog
                  </SiteLink>
                </li>
                <li>
                  <SiteLink
                    href="https://github.com/cacheplane/b4run"
                    data-cta-id="header_github"
                    onClick={() => setIsOpen(false)}
                    className={styles.menuLink}
                  >
                    GitHub {count}
                  </SiteLink>
                </li>
              </ul>
              <div className={styles.menuActions}>
                <Button
                  href={DOWNLOAD_PATH}
                  variant="accent"
                  data-cta-id="header_download"
                  onClick={() => setIsOpen(false)}
                >
                  Download
                </Button>
                <CopyCommand
                  command="npm create b4-app@latest my-agent"
                  surface="mobile_nav"
                  className={styles.menuCommand ?? ""}
                />
              </div>
            </div>
          </div>
        </div>
      </dialog>
    </>
  )
}
