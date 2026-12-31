import { Card } from "../ui/Card"
import styles from "./blog.module.css"
import { PostCover } from "./PostCover"
import { formatPostDate, postKind } from "./post-format"
import type { Post } from "./post-index"

interface PostCardProps {
  readonly post: Post
  /** h3 where the cards sit under a section heading (a post's related posts). */
  readonly heading?: "h2" | "h3"
}

export function PostCard({ post, heading: Heading = "h2" }: PostCardProps) {
  return (
    <Card href={`/blog/${encodeURIComponent(post.slug)}`} className={styles.card}>
      <PostCover post={post} className={styles.cover} />
      <div className={styles.cardText}>
        <span className={styles.kind}>{postKind(post)}</span>
        <Heading>{post.title}</Heading>
        <p>{post.description}</p>
        <p className={styles.meta}>
          <time dateTime={post.date}>{formatPostDate(post.date)}</time>
          <span>{post.readingTimeMinutes} min read</span>
        </p>
      </div>
    </Card>
  )
}
