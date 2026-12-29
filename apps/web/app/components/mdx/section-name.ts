import { type RefObject, useEffect, useState } from "react"

/** The heading a block sits under: the last one before it in its article. */
export function headingBefore(element: Element): Element | null {
  const root = element.closest("article") ?? document
  let found: Element | null = null
  for (const heading of root.querySelectorAll("h1, h2, h3, h4")) {
    if (!(element.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_PRECEDING)) break
    found = heading
  }
  return found
}

/**
 * An accessible name for a block that MDX gives none (a tab list), taken from
 * the heading above it. The fallback is used until the page has hydrated.
 */
export function useSectionName(ref: RefObject<Element | null>, fallback: string): string {
  const [name, setName] = useState("")
  useEffect(() => {
    setName((ref.current && headingBefore(ref.current)?.textContent?.trim()) || "")
  }, [ref])
  return name || fallback
}
