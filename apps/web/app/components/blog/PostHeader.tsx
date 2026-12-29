import Image from "next/image"
import Link from "next/link"
import { Icon } from "../ui/Icon"
import { SiteLink } from "../ui/SiteLink"
import styles from "./blog.module.css"
import { formatPostDate, postAuthor, postKind } from "./post-format"
import type { Post } from "./post-index"

/** The way back, the title, the description, then who wrote it, when, and its tags. */
export function PostHeader({ post }: { readonly post: Post }) {
  const author = postAuthor(post)
  return (
    <header className={styles.postHeader}>
      <Link href="/blog" data-ui="nav-item" className={styles.back}>
        <Icon name="arrowLeft" />
        All posts
      </Link>
      <h1>{post.title}</h1>
      <p>{post.description}</p>
      <div className={styles.byline}>
        <div className={styles.author}>
          <Image src={author.avatar} alt="" width={44} height={44} />
          <div>
            <SiteLink href={author.url}>{author.name}</SiteLink>
            <p className={styles.meta}>
              <time dateTime={post.date}>{formatPostDate(post.date)}</time>
              {post.updated !== undefined && (
                <span>
                  Updated <time dateTime={post.updated}>{formatPostDate(post.updated)}</time>
                </span>
              )}
              <span>{postKind(post)}</span>
              <span>{post.readingTimeMinutes} min read</span>
            </p>
          </div>
        </div>
        {post.tags.length > 0 && (
          <ul aria-label="Tags" className={styles.tags}>
            {post.tags.map((tag) => (
              <li key={tag}>
                <Link href={`/blog/tags/${tag}`} data-ui="chip">
                  {tag}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </header>
  )
}
