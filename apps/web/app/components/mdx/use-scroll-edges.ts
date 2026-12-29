"use client"

import { type RefObject, useEffect, useState } from "react"

/** The sides a sideways-scrolling box still has content on. */
export type ScrollEdges = "none" | "start" | "end" | "both"

function edgesOf(element: HTMLElement): ScrollEdges {
  const hidden = element.scrollWidth - element.clientWidth
  // A pixel of rounding is not hidden content.
  if (hidden <= 1) return "none"
  const start = element.scrollLeft > 1
  const end = element.scrollLeft < hidden - 1
  return start && end ? "both" : start ? "start" : "end"
}

/**
 * Which sides of a scroller are cut off, kept up to date as it scrolls and
 * resizes. Phones and macOS draw no scrollbar until a scroll is under way, so
 * the styles mark the cut edge instead (prose.css, `[data-scroll-edges]`).
 * `selector` picks the scroller inside `ref`; `contentKey` changes when it is replaced.
 */
export function useScrollEdges(
  ref: RefObject<HTMLElement | null>,
  { selector, contentKey }: { readonly selector?: string; readonly contentKey?: unknown } = {},
): ScrollEdges {
  const [edges, setEdges] = useState<ScrollEdges>("none")
  // biome-ignore lint/correctness/useExhaustiveDependencies: contentKey is the trigger; the DOM is read inside
  useEffect(() => {
    const root = ref.current
    const scroller = selector ? root?.querySelector<HTMLElement>(selector) : root
    if (!scroller) return
    const measure = () => setEdges(edgesOf(scroller))
    measure()
    scroller.addEventListener("scroll", measure, { passive: true })
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure)
    observer?.observe(scroller)
    // The content's own width changes when fonts load or lines wrap.
    if (scroller.firstElementChild) observer?.observe(scroller.firstElementChild)
    return () => {
      scroller.removeEventListener("scroll", measure)
      observer?.disconnect()
    }
  }, [ref, selector, contentKey])
  return edges
}
