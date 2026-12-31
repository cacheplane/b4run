"use client"

import { type KeyboardEvent, useRef, useState } from "react"

const ARROWS: Readonly<Record<string, number>> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
}

/**
 * A radio group with one tab stop. Arrows move the choice and the focus together
 * and wrap; Home and End go to the ends. `initial` is also what the figure shows
 * before, or without, JavaScript.
 *
 * The group needs a name, and Biome wants the role written beside the name:
 *
 *   <div {...groupProps} role="radiogroup" aria-label="Ending">
 *     <button {...optionProps("failed")}>Failed</button>
 */
export function useRadioGroup<T extends string>(options: readonly T[], initial: T) {
  const [value, setValue] = useState(initial)
  const buttons = useRef(new Map<T, HTMLButtonElement>())

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // Alt and Command with an arrow are the browser's own Back and Forward.
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const last = options.length - 1
    const arrow = ARROWS[event.key]
    let next: number
    if (arrow !== undefined) {
      next = (options.indexOf(value) + arrow + options.length) % options.length
    } else if (event.key === "Home") next = 0
    else if (event.key === "End") next = last
    else return
    event.preventDefault()
    const option = options[next]
    if (option === undefined) return
    setValue(option)
    buttons.current.get(option)?.focus()
  }

  return {
    value,
    groupProps: { role: "radiogroup" as const, onKeyDown },
    optionProps: (option: T) => ({
      ref: (button: HTMLButtonElement | null) => {
        if (button) buttons.current.set(option, button)
        else buttons.current.delete(option)
      },
      type: "button" as const,
      role: "radio" as const,
      "aria-checked": option === value,
      tabIndex: option === value ? 0 : -1,
      onClick: () => setValue(option),
    }),
  }
}
