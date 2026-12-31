import Link from "next/link"
import styles from "./blog.module.css"
import { PostCover } from "./PostCover"
import { formatPostDate, postAuthor, postKind } from "./post-format"
import type { Post } from "./post-index"

/** The newest featured post, with its cover above the text, or beside it from 1024px. */
export function FeaturedPostCard({ post }: { readonly post: Post }) {
  return (
    <Link
      href={`/blog/${encodeURIComponent(post.slug)}`}
      data-ui="panel"
      data-tone="tint"
      className={styles.featured}
    >
      <PostCover post={post} className={styles.cover} />
      <div className={styles.featuredText}>
        <span className={styles.kind}>{postKind(post)}</span>
        <h2>{post.title}</h2>
        <p>{post.description}</p>
        <p className={styles.meta}>
          <time dateTime={post.date}>{formatPostDate(post.date)}</time>
          <span>{post.readingTimeMinutes} min read</span>
          <span>{postAuthor(post).name}</span>
        </p>
      </div>
    </Link>
  )
}
