import Image from "next/image"
import Link from "next/link"
import { Icon } from "../ui/Icon"
import styles from "./blog.module.css"
import { formatPostDate, postAuthor } from "./post-format"
import type { Post } from "./post-index"

export function PostMeta({ post }: { readonly post: Post }) {
  const author = postAuthor(post)
  return (
    <div className={styles.rail}>
      <Link href="/blog" data-ui="nav-item" className={styles.back}>
        <Icon name="arrowLeft" />
        All posts
      </Link>
      <dl>
        <div>
          <dt>Author</dt>
          <dd className={styles.author}>
            <Image src={author.avatar} alt="" width={32} height={32} />
            <a href={author.url} target="_blank" rel="noopener noreferrer">
              {author.name}
            </a>
          </dd>
        </div>
        <div>
          <dt>Published</dt>
          <dd>
            <time dateTime={post.date}>{formatPostDate(post.date)}</time>
          </dd>
        </div>
        <div>
          <dt>Reading time</dt>
          <dd>{post.readingTimeMinutes} min</dd>
        </div>
        {post.tags.length > 0 && (
          <div>
            <dt>Tags</dt>
            <dd className={styles.tags}>
              {post.tags.map((tag) => (
                <Link key={tag} href={`/blog/tags/${tag}`} data-ui="chip">
                  {tag}
                </Link>
              ))}
            </dd>
          </div>
        )}
      </dl>
    </div>
  )
}
