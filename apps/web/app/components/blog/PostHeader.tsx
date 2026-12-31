import Image from "next/image"
import Link from "next/link"
import { Icon } from "../ui/Icon"
import { SiteLink } from "../ui/SiteLink"
import styles from "./blog.module.css"
import { formatPostDate, postAuthor, postKind } from "./post-format"
import type { Post } from "./post-index"

/** The way back, what the post is and when it ran, the title, the description, then who wrote it. */
export function PostHeader({ post }: { readonly post: Post }) {
  const author = postAuthor(post)
  return (
    <header className={styles.postHeader}>
      <Link href="/blog" data-ui="nav-item" className={styles.back}>
        <Icon name="arrowLeft" />
        All posts
      </Link>
      <p className={styles.eyebrow}>
        <span className={styles.eyebrowKind}>{postKind(post)}</span>
        <time dateTime={post.date}>{formatPostDate(post.date)}</time>
        {post.updated !== undefined && (
          <span>
            Updated <time dateTime={post.updated}>{formatPostDate(post.updated)}</time>
          </span>
        )}
        <span>{post.readingTimeMinutes} min read</span>
      </p>
      <h1>{post.title}</h1>
      <p className={styles.lede}>{post.description}</p>
      <div className={styles.author}>
        <Image src={author.avatar} alt="" width={44} height={44} />
        <div>
          <SiteLink href={author.url}>{author.name}</SiteLink>
          <p>{author.role}</p>
        </div>
      </div>
    </header>
  )
}
