import type { ComponentType } from "react"
import type { Post } from "../post-index"

/**
 * Figures a post can open with, above its columns, keyed by the `leadFigure` in
 * its frontmatter. Import client ones from `lazy-figures.tsx`:
 *
 *   "release-0-15-endings": EndingsFigure,
 */
export const leadFigures: Record<string, ComponentType> = {}

/** The figure a post opens with, if any. A key nobody registered fails the build. */
export function leadFigureFor(post: Pick<Post, "slug" | "leadFigure">): ComponentType | undefined {
  if (post.leadFigure === undefined) return undefined
  const figure = leadFigures[post.leadFigure]
  if (!figure) {
    throw new Error(`Post ${post.slug} names an unregistered leadFigure "${post.leadFigure}"`)
  }
  return figure
}
