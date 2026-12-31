import { type RefObject, useEffect } from "react"

/**
 * A long outline scrolls in its own rail (the nearest `[data-rail]` around the
 * nav): keeps the entry marked `aria-current="location"` in view as `currentId`
 * changes, and shows the outline from its top when nothing is current.
 */
export function useKeepCurrentInView(
  navRef: RefObject<HTMLElement | null>,
  currentId: string | null,
): void {
  useEffect(() => {
    const rail = navRef.current?.closest("[data-rail]")
    if (!rail) return
    if (!currentId) {
      rail.scrollTop = 0
      return
    }
    const current = navRef.current?.querySelector('[aria-current="location"]')
    if (!current) return
    const view = rail.getBoundingClientRect()
    const box = current.getBoundingClientRect()
    if (box.top < view.top || box.bottom > view.bottom)
      rail.scrollTop += box.top - view.top - view.height / 3
  }, [navRef, currentId])
}
