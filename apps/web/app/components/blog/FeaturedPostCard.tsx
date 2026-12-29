import Link from "next/link"
import styles from "./blog.module.css"
import { formatPostDate, postAuthor, postKind } from "./post-format"
import type { Post } from "./post-index"

export function FeaturedPostCard({ post }: { readonly post: Post }) {
  return (
    <Link
      href={`/blog/${encodeURIComponent(post.slug)}`}
      data-ui="panel"
      data-tone="tint"
      className={styles.featured}
    >
      <h2>{post.title}</h2>
      <p>{post.description}</p>
      <p className={styles.meta}>
        <time dateTime={post.date}>{formatPostDate(post.date)}</time>
        <span>{postKind(post)}</span>
        <span>{post.readingTimeMinutes} min read</span>
        <span>{postAuthor(post).name}</span>
      </p>
    </Link>
  )
}
