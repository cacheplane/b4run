import type { KeyboardEvent } from "react"

/**
 * Arrow, Home and End keys for a horizontal `role="tablist"`: selects the
 * neighbouring tab and moves focus to it (the APG tabs pattern).
 */
export function onTabListKeyDown(
  event: KeyboardEvent<HTMLElement>,
  active: number,
  select: (index: number) => void,
): void {
  const tabs = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')]
  const last = tabs.length - 1
  const next =
    event.key === "ArrowRight"
      ? active === last
        ? 0
        : active + 1
      : event.key === "ArrowLeft"
        ? active === 0
          ? last
          : active - 1
        : event.key === "Home"
          ? 0
          : event.key === "End"
            ? last
            : null
  if (next === null) return
  event.preventDefault()
  select(next)
  tabs[next]?.focus()
}
