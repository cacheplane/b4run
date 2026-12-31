import { Card } from "../ui/Card"
import styles from "./blog.module.css"
import { PostCover } from "./PostCover"
import { formatPostDate, postKind } from "./post-format"
import type { Post } from "./post-index"

export function PostCard({ post }: { readonly post: Post }) {
  return (
    <Card href={`/blog/${encodeURIComponent(post.slug)}`} className={styles.card}>
      <PostCover post={post} className={styles.cover} />
      <div className={styles.cardText}>
        <span className={styles.kind}>{postKind(post)}</span>
        <h2>{post.title}</h2>
        <p>{post.description}</p>
        <p className={styles.meta}>
          <time dateTime={post.date}>{formatPostDate(post.date)}</time>
          <span>{post.readingTimeMinutes} min read</span>
        </p>
      </div>
    </Card>
  )
}
