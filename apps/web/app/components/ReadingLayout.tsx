import type { ReactNode } from "react"

interface ReadingLayoutProps {
  readonly left: ReactNode
  /** Names the left complementary landmark (two unnamed asides are ambiguous). */
  readonly leftLabel: string
  readonly right: ReactNode
  readonly rightLabel: string
  readonly children: ReactNode
}

/**
 * Docs and blog posts: a tinted left rail (from 768px), the article column,
 * and the outline on the right (from 1280px). Geometry is in ui.css under
 * `[data-ui="reading-layout"]`.
 */
export function ReadingLayout({
  left,
  leftLabel,
  right,
  rightLabel,
  children,
}: ReadingLayoutProps) {
  return (
    <div data-ui="reading-layout">
      <aside aria-label={leftLabel} data-rail="nav" data-docs-nav-scroller>
        {left}
      </aside>
      <main id="content" tabIndex={-1}>
        {children}
      </main>
      <aside aria-label={rightLabel} data-rail="toc">
        {right}
      </aside>
    </div>
  )
}
