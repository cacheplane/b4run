"use client"

import { usePathname } from "next/navigation"
import { useEffect, useId, useRef, useState } from "react"
import { BrandLogo } from "./BrandLogo"
import { MobileDocsNav } from "./docs/MobileDocsNav"
import styles from "./homepage/header.module.css"
import { DOWNLOAD_PATH, siteNavFor } from "./site-links"
import { Button } from "./ui/Button"
import { CopyCommand } from "./ui/CopyCommand"
import { Icon } from "./ui/Icon"
import { SiteLink } from "./ui/SiteLink"

/**
 * Full-screen mobile menu. Visible only below the md breakpoint.
 *
 * Trigger: hamburger button in the header.
 * Overlay: a full-viewport sheet with the header's links, the Download
 *          button and the framework's scaffold command. On a docs page the
 *          documentation nav comes first.
 * Close: × button, Esc, or tapping any link.
 */
export function MobileMenu() {
  const pathname = usePathname()
  const [isOpen, setIsOpen] = useState(false)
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

  // Do not leave an active modal hidden by the md:hidden breakpoint.
  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 48rem)")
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
        className="md:hidden fixed inset-0 z-50 m-0 h-dvh max-h-none w-full max-w-none border-0 bg-page p-0"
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

          <div data-ui="container" className={isDocsPage ? "pt-6 pb-10" : "pt-2 pb-10"}>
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
                {siteNavFor(pathname).map((link) => (
                  <li key={link.label}>
                    <SiteLink
                      href={link.href}
                      data-cta-id={link.headerCtaId}
                      onClick={() => setIsOpen(false)}
                      className={styles.menuLink}
                      {...(link.active ? { "aria-current": "page" as const } : {})}
                    >
                      {link.label}
                    </SiteLink>
                  </li>
                ))}
                <li>
                  <SiteLink
                    href="https://github.com/cacheplane/b4run"
                    data-cta-id="header_github"
                    onClick={() => setIsOpen(false)}
                    className={styles.menuLink}
                  >
                    GitHub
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
