"use client"
import {
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react"
import type { ScrollTrigger } from "../motion/gsap"
import { DESKTOP, FULL, REDUCE } from "../motion/media"
import styles from "./tour.module.css"
import type { TourTab } from "./tour-stops"

/** GSAP, loaded only where the tour can pin. */
type Motion = typeof import("../motion/gsap")

const cardsOf = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>("[data-stop]")]
const headerHeight = () => document.querySelector("header")?.getBoundingClientRect().height ?? 0
/** What Tab reaches first in a card. */
const FOCUSABLE = 'a[href], button, [tabindex="0"]'
/** The least space above and below the heading and stage while both are pinned. */
const PIN_MARGIN = 32

/**
 * How far one stop scrolls: a little under half the viewport, and always more
 * than two 120px wheel ticks, so no tick can pass over a file.
 */
const stopLength = () => Math.max(260, window.innerHeight * 0.45)

/**
 * Runs `change`, which makes the tour taller or shorter, without moving a reader
 * who is already below it: a link to a later section must still land there.
 */
function keepPlace<T>(root: HTMLElement, change: () => T): T {
  const next = root.closest("section")?.nextElementSibling
  const before = next?.getBoundingClientRect().top
  const result = change()
  if (next && before !== undefined && before <= window.innerHeight / 2) {
    window.scrollBy({ top: next.getBoundingClientRect().top - before, behavior: "instant" })
  }
  return result
}

/** The stop a pinned scroll position shows: equal stretches, the first included. */
export const stopAt = (progress: number, count: number) =>
  Math.min(count - 1, Math.floor(progress * count))

/**
 * Behaviour for the folder tour. The server renders every stop as a stacked
 * card (`children`); this island adds the chip bar's current marker, and, at
 * desktop sizes with motion on, pins the heading and the stage, with the file
 * tree as a tablist beside one card at a time.
 *
 * Pinned, the page scrolls freely (no snap) and the other cards are only
 * transparent, never hidden, so Tab walks every card in order. A card that takes
 * focus is shown at once and the page moves to its stop.
 */
export function TourClient({
  stops,
  heading,
  children,
}: {
  readonly stops: readonly TourTab[]
  /** The section's heading; it stays above the stage while that is pinned. */
  readonly heading: ReactNode
  readonly children: ReactNode
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const pinRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const chipsRef = useRef<HTMLElement>(null)
  const markerRef = useRef<HTMLSpanElement>(null)
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([])
  const triggerRef = useRef<ScrollTrigger | null>(null)
  const motionRef = useRef<Motion | null>(null)
  const pinnedRef = useRef(false)
  const activeRef = useRef(0)
  // The stop a chip or tab is scrolling to; the observer waits for it (see goTo).
  const navigatingRef = useRef<number | null>(null)
  const navigatingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [active, setActive] = useState(0)
  const [pinned, setPinned] = useState(false)
  const [moved, setMoved] = useState(false)
  const count = stops.length
  const current = stops[active]

  const moveTo = useCallback((index: number) => {
    if (index === activeRef.current) return
    activeRef.current = index
    setActive(index)
    setMoved(true)
  }, [])

  // Pin at desktop sizes with motion on. Otherwise the cards stay stacked, and
  // GSAP is never downloaded.
  useEffect(() => {
    const root = rootRef.current
    const pin = pinRef.current
    const stage = stageRef.current
    if (!root || !pin || !stage) return
    const pinWith = (motion: Motion) => {
      const { gsap, ScrollTrigger, withMotion } = motion
      motionRef.current = motion
      return withMotion(
        root,
        {
          reduce: () => {
            root.removeAttribute("data-pinned")
          },
          full: ({ desktop }) => {
            if (!desktop) return undefined
            const cards = cardsOf(root)
            root.setAttribute("data-pinned", "true")
            // The cards share one grid cell once pinned: clear all but the current one
            // before the pin measures. Opacity, not visibility, keeps them focusable.
            for (const [index, card] of cards.entries()) {
              const shown = index === activeRef.current
              card.toggleAttribute("data-current", shown)
              if (!shown) gsap.set(card, { opacity: 0 })
            }
            pinnedRef.current = true
            setPinned(true)
            triggerRef.current = ScrollTrigger.create({
              trigger: pin,
              pin,
              // Centred under the header: the heading with the stage when both fit,
              // else the stage alone, with the heading scrolled out above it.
              start: () => {
                const top = headerHeight()
                const room = window.innerHeight - top
                const block = pin.offsetHeight
                const held = block + 2 * PIN_MARGIN <= room ? block : stage.offsetHeight
                return `clamp(top ${Math.round(top + (room - held) / 2 - (block - held))}px)`
              },
              end: () => `+=${count * stopLength()}`,
              invalidateOnRefresh: true,
              onUpdate: (self) => {
                const index = stopAt(self.progress, count)
                // While scrolling to a chosen tab, skip the stops passed on the way.
                if (navigatingRef.current !== null) {
                  if (index !== navigatingRef.current) return
                  navigatingRef.current = null
                  clearTimeout(navigatingTimer.current)
                }
                moveTo(index)
              },
            })
            // A web font swap changes the tour's height; re-measure the pin once fonts load.
            document.fonts?.ready.then(() => {
              if (triggerRef.current) ScrollTrigger.refresh()
            })
            return () => {
              triggerRef.current = null
              pinnedRef.current = false
              setPinned(false)
              const tabs = tabRefs.current.filter((tab): tab is HTMLButtonElement => tab !== null)
              const moving = [...cards, ...tabs, ...(markerRef.current ? [markerRef.current] : [])]
              gsap.killTweensOf(moving)
              gsap.set(moving, { clearProps: "opacity,transform" })
              for (const card of cards) card.removeAttribute("data-current")
              root.removeAttribute("data-pinned")
            }
          },
        },
        { desktop: DESKTOP },
      )
    }
    const queries = [DESKTOP, FULL].map((query) => window.matchMedia(query))
    let stop: (() => void) | undefined
    let unmounted = false
    const unwatch = () => {
      for (const query of queries) query.removeEventListener("change", load)
    }
    const load = () => {
      if (!queries.every((query) => query.matches)) return
      unwatch()
      import("../motion/gsap").then(
        (motion) => {
          if (!unmounted) stop = keepPlace(root, () => pinWith(motion))
        },
        // Without GSAP the cards stay stacked, which is the whole tour.
        () => undefined,
      )
    }
    for (const query of queries) query.addEventListener("change", load)
    load()
    return () => {
      unmounted = true
      unwatch()
      stop?.()
    }
  }, [count, moveTo])

  // Stacked: the card crossing the upper middle of the viewport is the current one.
  useEffect(() => {
    const root = rootRef.current
    if (!root || typeof IntersectionObserver === "undefined") return
    const cards = cardsOf(root)
    // Above the tour no card crosses that line, so the first card dropping below it
    // (its region reaches up past the top of the page) resets the chip bar.
    const start = new IntersectionObserver(
      (entries) => {
        if (pinnedRef.current || navigatingRef.current !== null) return
        if (entries.at(-1)?.isIntersecting === false) moveTo(0)
      },
      { rootMargin: "1000000px 0px -55% 0px" },
    )
    if (cards[0]) start.observe(cards[0])
    const observer = new IntersectionObserver(
      (entries) => {
        if (pinnedRef.current) return
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          const index = Number((entry.target as HTMLElement).dataset.stop)
          // While scrolling to a chosen card, skip the cards passed on the way.
          if (navigatingRef.current !== null) {
            if (index !== navigatingRef.current) continue
            navigatingRef.current = null
            clearTimeout(navigatingTimer.current)
          }
          moveTo(index)
        }
      },
      { rootMargin: "-40% 0px -55% 0px" },
    )
    for (const card of cards) observer.observe(card)
    return () => {
      start.disconnect()
      observer.disconnect()
      clearTimeout(navigatingTimer.current)
    }
  }, [moveTo])

  // Keep the current chip in view inside the chip bar (horizontally only).
  useEffect(() => {
    const chips = chipsRef.current
    const chip = chips?.querySelector<HTMLElement>(`[data-chip="${active}"]`)
    if (chips && chip) chips.scrollLeft = Math.max(0, chip.offsetLeft - 16)
  }, [active])

  // Pinned: fade the new card in, slide the marker to its row, settle an added file.
  const activeState = current?.state
  useEffect(() => {
    const root = rootRef.current
    const gsap = motionRef.current?.gsap
    if (!pinned || !root || !gsap) return
    const cards = cardsOf(root)
    const shown = cards[active]
    for (const card of cards) card.toggleAttribute("data-current", card === shown)
    const hide = gsap.to(
      cards.filter((card) => card !== shown),
      { opacity: 0, duration: 0.15, overwrite: "auto" },
    )
    const show = shown
      ? gsap.fromTo(
          shown,
          { opacity: 0, y: 12 },
          { opacity: 1, y: 0, duration: 0.3, ease: "power2.out", overwrite: "auto" },
        )
      : undefined
    const tab = tabRefs.current[active]
    const marker = markerRef.current
    const slide =
      tab && marker
        ? gsap.to(marker, {
            y: tab.offsetTop + tab.offsetHeight / 2 - marker.offsetHeight / 2,
            duration: 0.25,
            ease: "power2.out",
          })
        : undefined
    const settle =
      tab && activeState === "added"
        ? gsap.fromTo(tab, { x: -8 }, { x: 0, duration: 0.25, ease: "power2.out" })
        : undefined
    return () => {
      for (const tween of [hide, show, slide, settle]) tween?.kill()
      // A quick scroll ends the slide part-way: put the name back in line.
      if (tab && settle) gsap.set(tab, { clearProps: "transform" })
    }
  }, [active, activeState, pinned])

  /** Until stop `index` arrives (or 1s passes), scroll updates for other stops are ignored. */
  function navigateTo(index: number) {
    navigatingRef.current = index
    clearTimeout(navigatingTimer.current)
    navigatingTimer.current = setTimeout(() => {
      navigatingRef.current = null
    }, 1000)
  }

  /** Scrolls to the middle of a stop's stretch of the pin. */
  function scrollToStop(trigger: ScrollTrigger, index: number, behavior: ScrollBehavior) {
    const length = (trigger.end - trigger.start) / count
    window.scrollTo({ top: trigger.start + (index + 0.5) * length, behavior })
  }

  // Pinned: focus arriving in a card, by Tab either way or from a screen reader,
  // shows that card. The browser scrolls to the focused control's place in the
  // page after this event, so the move to the card's stop waits for a frame.
  function onCardFocus(event: FocusEvent<HTMLDivElement>) {
    if (!pinnedRef.current) return
    const index = Number(event.target.closest<HTMLElement>("[data-stop]")?.dataset.stop ?? -1)
    if (index < 0) return
    const atStop = () => {
      const trigger = triggerRef.current
      if (!trigger) return true
      const progress = (window.scrollY - trigger.start) / (trigger.end - trigger.start)
      return progress >= 0 && progress <= 1 && stopAt(progress, count) === index
    }
    if (index === activeRef.current && atStop()) return
    navigateTo(index)
    moveTo(index)
    requestAnimationFrame(() => {
      const trigger = triggerRef.current
      if (!trigger || activeRef.current !== index || atStop()) return
      scrollToStop(trigger, index, "instant")
    })
  }

  /** Shows stop `index`; when stacked, scrolls to its card and returns it. */
  function goTo(index: number): HTMLElement | undefined {
    moveTo(index)
    const trigger = triggerRef.current
    if (trigger) {
      navigateTo(index)
      scrollToStop(trigger, index, "smooth")
      return undefined
    }
    const card = document.getElementById(`tour-${stops[index]?.id}`)
    if (!card) return
    navigateTo(index)
    const behavior = window.matchMedia(REDUCE).matches ? "auto" : "smooth"
    card.scrollIntoView({ block: "start", behavior })
    return card
  }

  // A plain click on a chip scrolls there smoothly (unless motion is reduced);
  // modified clicks keep the link's own behaviour, and without JS it is a jump link.
  function onChipClick(event: MouseEvent<HTMLAnchorElement>, index: number) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return
    }
    event.preventDefault()
    const card = goTo(index)
    // Name the card in the URL without a new history entry, as the jump link would.
    history.replaceState(null, "", `#tour-${stops[index]?.id}`)
    // Tab continues inside the card. Only here, not in goTo: the tablist keeps focus.
    card?.focus({ preventScroll: true })
  }

  function onTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    // Tab goes on into the chosen file's card, not the first card in the page.
    if (event.key === "Tab" && !event.shiftKey && pinnedRef.current) {
      const card = rootRef.current && cardsOf(rootRef.current)[index]
      const target = card?.querySelector<HTMLElement>(FOCUSABLE)
      if (!target) return
      event.preventDefault()
      target.focus({ preventScroll: true })
      return
    }
    const moves: Record<string, number> = {
      ArrowDown: index + 1,
      ArrowRight: index + 1,
      ArrowUp: index - 1,
      ArrowLeft: index - 1,
      Home: 0,
      End: count - 1,
    }
    const target = moves[event.key]
    if (target === undefined) return
    event.preventDefault()
    const next = (target + count) % count
    tabRefs.current[next]?.focus()
    goTo(next)
  }

  return (
    <div
      ref={rootRef}
      className={styles.client}
      data-tour="root"
      style={{ "--stops": count } as CSSProperties}
    >
      <div ref={pinRef} data-tour="pin">
        {heading}
        <nav ref={chipsRef} className={styles.chips} data-tour="chips" aria-label="Jump to a file">
          {stops.map((stop, index) => (
            <a
              key={stop.id}
              href={`#tour-${stop.id}`}
              className={styles.chip}
              data-chip={index}
              aria-current={index === active ? "true" : undefined}
              onClick={(event) => onChipClick(event, index)}
            >
              {stop.state === "added" ? <span aria-hidden="true">+ </span> : null}
              {stop.file}
              {stop.state === "added" ? <span className="sr-only"> (added)</span> : null}
            </a>
          ))}
        </nav>
        <div ref={stageRef} className={styles.stage} data-tour="stage">
          <div className={styles.tree}>
            <p className={styles.treeRoot}>my-agent/src/app/hello/</p>
            <div className={styles.tabsFrame}>
              <span ref={markerRef} className={styles.marker} aria-hidden="true" />
              <div
                role="tablist"
                aria-label="Files in my-agent/src/app/hello"
                aria-orientation="vertical"
                className={styles.tabs}
              >
                {stops.map((stop, index) => (
                  <button
                    key={stop.id}
                    ref={(node) => {
                      tabRefs.current[index] = node
                    }}
                    type="button"
                    role="tab"
                    id={`tour-tab-${stop.id}`}
                    className={styles.tab}
                    aria-selected={index === active}
                    aria-controls={`tour-${stop.id}`}
                    tabIndex={index === active ? 0 : -1}
                    data-state={stop.state}
                    data-settled={stop.state === "scaffolded" || index <= active}
                    onClick={() => goTo(index)}
                    onKeyDown={(event) => onTabKeyDown(event, index)}
                  >
                    {stop.state === "added" ? <span aria-hidden="true">+</span> : null}
                    {stop.file}
                    <span className="sr-only">
                      {stop.state === "added" ? ", added" : ", scaffolded"}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: It only listens for focus bubbling up from the cards' own controls. */}
          <div className={styles.cards} onFocus={onCardFocus}>
            {children}
          </div>
        </div>
      </div>
      <p className="sr-only" aria-live="polite">
        {moved && current ? `${current.file}, ${active + 1} of ${count}` : ""}
      </p>
    </div>
  )
}
