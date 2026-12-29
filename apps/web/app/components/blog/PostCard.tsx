import { Card } from "../ui/Card"
import styles from "./blog.module.css"
import { formatPostDate, postKind } from "./post-format"
import type { Post } from "./post-index"

export function PostCard({ post }: { readonly post: Post }) {
  return (
    <Card href={`/blog/${encodeURIComponent(post.slug)}`} className={styles.card}>
      <h2>{post.title}</h2>
      <p>{post.description}</p>
      <p className={styles.meta}>
        <time dateTime={post.date}>{formatPostDate(post.date)}</time>
        <span>{postKind(post)}</span>
        <span>{post.readingTimeMinutes} min</span>
      </p>
    </Card>
  )
}
