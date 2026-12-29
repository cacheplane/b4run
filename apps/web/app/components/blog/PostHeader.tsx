import Image from "next/image"
import Link from "next/link"
import styles from "./blog.module.css"
import { formatPostDate, postAuthor, postKind } from "./post-format"
import type { Post } from "./post-index"

export function PostHeader({ post }: { readonly post: Post }) {
  const author = postAuthor(post)
  return (
    <header className={styles.postHeader}>
      <h1>{post.title}</h1>
      <p>{post.description}</p>
      <p className={styles.meta}>
        <time dateTime={post.date}>{formatPostDate(post.date, "long")}</time>
        <span>{postKind(post)}</span>
        <span>{post.readingTimeMinutes} min read</span>
      </p>

      {/* Phones only: from 768px the PostMeta rail carries the author and tags. */}
      <div className="mt-4 md:hidden">
        <div className={styles.author}>
          <Image src={author.avatar} alt="" width={32} height={32} />
          <a href={author.url} target="_blank" rel="noopener noreferrer">
            {author.name}
          </a>
        </div>
        {post.tags.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-2">
            {post.tags.map((tag) => (
              <Link key={tag} href={`/blog/tags/${tag}`} data-ui="chip">
                {tag}
              </Link>
            ))}
          </div>
        )}
      </div>
    </header>
  )
}
