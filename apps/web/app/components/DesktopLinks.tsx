import {
  type CSSProperties,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import styles from "./homepage/header.module.css"
import { NavPanel } from "./NavPanel"
import { BorderGlow, type GlowFrame, localSky } from "./SurfaceGlow"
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
            {expanded && <DesktopPanel id={id} panel={panel} onEnter={cancel} onNavigate={close} />}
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

function DesktopPanel({
  id,
  panel,
  onEnter,
  onNavigate,
}: {
  id: string
  panel: NavPanelData
  onEnter: () => void
  onNavigate: () => void
}) {
  const shell = useRef<HTMLDivElement>(null)
  const [frame, setFrame] = useState<GlowFrame | null>(null)
  useLayoutEffect(() => {
    const node = shell.current
    const trigger = node?.previousElementSibling
    const content = node?.firstElementChild
    if (!node || !(trigger instanceof HTMLElement) || !content) return
    const sky = localSky(new Date())
    const position = () => {
      const left = trigger.offsetLeft
      node.style.setProperty("--trigger-left", `${left}px`)
      const { width, height } = content.getBoundingClientRect()
      if (!width || !height) return
      setFrame({
        width,
        height,
        anchor: left - node.offsetLeft + trigger.offsetWidth * sky.spot,
        tone: sky.tone,
      })
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(content)
    if (node.offsetParent) observer.observe(node.offsetParent)
    if (node.parentElement) observer.observe(node.parentElement)
    return () => observer.disconnect()
  }, [])
  return (
    <div
      id={id}
      ref={shell}
      className={styles.shell}
      data-columns={panel.columns.length}
      onPointerEnter={onEnter}
      // The icon tiles pick up the same light as the panel's edge.
      {...(frame ? { style: { "--glow": `var(--menu-${frame.tone})` } as CSSProperties } : {})}
    >
      <NavPanel panel={panel} onNavigate={onNavigate} />
      {frame && <BorderGlow {...frame} />}
    </div>
  )
}
