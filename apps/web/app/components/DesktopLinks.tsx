import { useCallback, useEffect, useId, useRef, useState } from "react"
import styles from "./homepage/header.module.css"
import { NavPanel } from "./NavPanel"
import { NAV_PANELS, type NavPanelData } from "./site-links"
import { Icon } from "./ui/Icon"
import { SiteLink } from "./ui/SiteLink"

export function DesktopLinks({ pathname }: { pathname: string }) {
  const [open, setOpen] = useState<NavPanelData | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const timer = useRef<number | null>(null)
  const prefix = useId()
  const cancel = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
  }, [])
  const close = useCallback(() => {
    cancel()
    setOpen(null)
  }, [cancel])
  const schedule = (panel: NavPanelData | null) => {
    cancel()
    timer.current = window.setTimeout(() => setOpen(panel), panel ? 100 : 150)
  }
  useEffect(() => cancel, [cancel])
  useEffect(() => {
    if (!open) return
    const outside = (event: Event) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) close()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        root.current?.querySelector<HTMLButtonElement>('button[aria-expanded="true"]')?.focus()
        close()
      }
    }
    const desktop = window.matchMedia("(min-width: 64rem)")
    desktop.addEventListener("change", close)
    document.addEventListener("pointerdown", outside)
    document.addEventListener("focusin", outside)
    document.addEventListener("keydown", onKeyDown)
    return () => {
      desktop.removeEventListener("change", close)
      document.removeEventListener("pointerdown", outside)
      document.removeEventListener("focusin", outside)
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [open, close])
  return (
    <div
      className={styles.links}
      ref={root}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse") schedule(null)
      }}
    >
      {NAV_PANELS.map((panel, index) => {
        const expanded = panel === open
        const id = `${prefix}-${index}`
        const active =
          pathname === panel.path ||
          pathname.startsWith(`${panel.path}/`) ||
          (pathname === "/" && panel.path === "/app")
        return (
          <div key={panel.path} className={styles.group}>
            <button
              type="button"
              className={styles.link}
              aria-expanded={expanded}
              aria-controls={expanded ? id : undefined}
              data-active={active || undefined}
              onPointerEnter={(event) => {
                if (event.pointerType === "mouse") schedule(panel)
              }}
              onFocus={() => {
                if (!expanded) close()
              }}
              onClick={() => {
                cancel()
                setOpen(expanded ? null : panel)
              }}
            >
              {panel.label}
              <Icon name="chevronRight" />
            </button>
            {expanded && (
              <div
                id={id}
                className={styles.shell}
                data-columns={panel.columns.length}
                ref={(node) => {
                  if (!node) return
                  const trigger = node.previousElementSibling
                  if (!(trigger instanceof HTMLElement)) return
                  const position = () =>
                    node.style.setProperty("--trigger-left", `${trigger.offsetLeft}px`)
                  position()
                  const observer = new ResizeObserver(position)
                  if (root.current) observer.observe(root.current)
                  return () => observer.disconnect()
                }}
                onPointerEnter={cancel}
              >
                <NavPanel panel={panel} onNavigate={close} />
              </div>
            )}
          </div>
        )
      })}
      <SiteLink
        className={styles.link}
        href="/blog"
        aria-current={pathname.startsWith("/blog") ? "page" : undefined}
        data-cta-id="header_blog"
        onPointerEnter={close}
        onFocus={close}
      >
        Blog
      </SiteLink>
    </div>
  )
}
