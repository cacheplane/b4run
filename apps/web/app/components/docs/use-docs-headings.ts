"use client"

import { usePathname } from "next/navigation"
import { useEffect, useState } from "react"

export interface DocsHeading {
  readonly id: string
  readonly text: string
  readonly level: 2 | 3
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
}

/** A heading's own text, without its copy-link affordance. */
function headingText(el: HTMLHeadingElement): string {
  if (!el.querySelector("[data-heading-anchor]")) return el.textContent?.trim() ?? ""
  const clone = el.cloneNode(true) as HTMLHeadingElement
  for (const anchor of clone.querySelectorAll("[data-heading-anchor]")) anchor.remove()
  return clone.textContent?.trim() ?? ""
}

/** Reads the H2/H3 outline of the current docs article, assigning ids where missing. */
export function collectDocsHeadings(root: ParentNode = document): {
  readonly headings: readonly DocsHeading[]
  readonly elements: readonly HTMLHeadingElement[]
} {
  const article = root.querySelector("article.prose-b4")
  if (!article) return { headings: [], elements: [] }
  const elements = Array.from(article.querySelectorAll<HTMLHeadingElement>("h2, h3"))
  const headings = elements.map((el) => {
    const text = headingText(el)
    const id = el.id || slugify(text)
    if (!el.id) el.id = id
    return { id, text, level: el.tagName === "H2" ? 2 : 3 } as const
  })
  return { headings, elements }
}

/** Where a jump puts a heading: the page's scroll padding, plus rounding slack. */
function readingLine(): number {
  const padding = Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop)
  return (Number.isFinite(padding) ? padding : 80) + 8
}

/**
 * The section being read: the last heading at or above the reading line. The
 * final sections of a page can never scroll up to that line, so at the bottom
 * the section named by the URL hash wins while it is on screen, then the last.
 */
function sectionInView(elements: readonly HTMLHeadingElement[]): string | null {
  const line = readingLine()
  const passed = elements.filter((el) => el.getBoundingClientRect().top <= line).length - 1
  const { scrollHeight } = document.documentElement
  const atBottom = window.scrollY > 0 && window.scrollY + window.innerHeight >= scrollHeight - 2
  if (!atBottom) return elements[passed]?.id ?? null
  const { hash } = window.location
  const target = elements.findIndex(({ id }) => hash === `#${id}` || hash === `#${encodeURI(id)}`)
  return elements[target > passed ? target : elements.length - 1]?.id ?? null
}

/**
 * The current docs page's headings plus the one being read. Re-collected on
 * every pathname change: the desktop TOC lives in the persistent docs layout,
 * so a mount-only read would keep showing the first page's outline after a
 * client-side navigation. The section is measured from scroll position, so it
 * is right after a jump of any length (an observer only reports headings that
 * cross its band).
 */
export function useDocsHeadings(): {
  readonly headings: readonly DocsHeading[]
  readonly activeId: string | null
} {
  const pathname = usePathname()
  const [headings, setHeadings] = useState<readonly DocsHeading[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)

  // biome-ignore lint/correctness/useExhaustiveDependencies: pathname is the trigger; the DOM is read inside
  useEffect(() => {
    const { headings: parsed, elements } = collectDocsHeadings()
    setHeadings(parsed)
    let frame = 0
    const measure = () => {
      frame = 0
      setActiveId(sectionInView(elements))
    }
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(measure)
    }
    measure()
    window.addEventListener("scroll", schedule, { passive: true })
    window.addEventListener("resize", schedule)
    window.addEventListener("hashchange", schedule)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener("scroll", schedule)
      window.removeEventListener("resize", schedule)
      window.removeEventListener("hashchange", schedule)
    }
  }, [pathname])

  return { headings, activeId }
}
