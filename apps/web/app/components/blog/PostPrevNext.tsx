import Link from "next/link"
import { Icon } from "../ui/Icon"
import type { Post } from "./post-index"

/** The neighbouring posts by date. `posts` is newest first, as getAllPosts returns it. */
export function PostPrevNext({
  slug,
  posts,
}: {
  readonly slug: string
  readonly posts: readonly Post[]
}) {
  const index = posts.findIndex((post) => post.slug === slug)
  if (index === -1) return null
  const older = posts[index + 1]
  const newer = posts[index - 1]
  if (!older && !newer) return null
  return (
    <nav aria-label="More posts" data-pager className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {older ? (
        <Link
          href={`/blog/${encodeURIComponent(older.slug)}`}
          data-ui="card"
          data-pager-card="prev"
        >
          <span data-pager-label>
            <Icon name="arrowLeft" />
            Previous
          </span>
          <strong>{older.title}</strong>
        </Link>
      ) : null}
      {newer ? (
        <Link
          href={`/blog/${encodeURIComponent(newer.slug)}`}
          data-ui="card"
          data-pager-card="next"
        >
          <span data-pager-label>
            Next
            <Icon name="arrowRight" />
          </span>
          <strong>{newer.title}</strong>
        </Link>
      ) : null}
    </nav>
  )
}
