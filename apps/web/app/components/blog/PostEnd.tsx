import Image from "next/image"
import Link from "next/link"
import { Card } from "../ui/Card"
import { Icon } from "../ui/Icon"
import { SiteLink } from "../ui/SiteLink"
import styles from "./blog.module.css"
import { PostCover } from "./PostCover"
import { formatPostDate, postAuthor } from "./post-format"
import type { Post } from "./post-index"

interface PostEndProps {
  readonly post: Post
  readonly related: readonly Post[]
}

/** The end of a post: its author, where to go next, its tags, then related posts. */
export function PostEnd({ post, related }: PostEndProps) {
  const author = postAuthor(post)
  return (
    <footer className={styles.end}>
      <div className={styles.endRow} {...(post.next ? { "data-has-next": "" } : {})}>
        <section aria-labelledby="author-title" className={styles.endAuthor}>
          <h2 id="author-title" className="sr-only">
            About the author
          </h2>
          {/* Small, so loaded with the page: a lazy one can show an empty circle. */}
          <Image src={author.avatar} alt="" width={56} height={56} loading="eager" />
          <div>
            <p className={styles.endName}>{author.name}</p>
            <p>{author.role}</p>
            <p className={styles.endBio}>{author.bio}</p>
            <ul className={styles.profiles}>
              {author.links.map(({ label, href }) => (
                <li key={href}>
                  <SiteLink href={href} rel="me noopener">
                    {label}
                  </SiteLink>
                </li>
              ))}
            </ul>
          </div>
        </section>
        {post.next && (
          <SiteLink href={post.next.href} data-ui="card" className={styles.next} data-no-arrow="">
            <span>Next step</span>
            <strong>
              {post.next.label}
              <Icon name="arrowRight" />
            </strong>
          </SiteLink>
        )}
      </div>
      {post.tags.length > 0 && (
        <ul className={styles.endTags} aria-label="Tags">
          {post.tags.map((tag) => (
            <li key={tag}>
              <Link href={`/blog/tags/${tag}`} data-ui="chip">
                {tag}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {related.length > 0 && (
        <section aria-labelledby="keep-reading-title" className={styles.keep}>
          <h2 id="keep-reading-title" className="text-h2">
            Keep reading
          </h2>
          <ul className={styles.keepGrid}>
            {related.map((other) => (
              <li key={other.slug}>
                <Card href={`/blog/${encodeURIComponent(other.slug)}`} className={styles.keepCard}>
                  <PostCover post={other} className={styles.cover} />
                  <div className={styles.keepText}>
                    <time dateTime={other.date}>{formatPostDate(other.date)}</time>
                    <h3>{other.title}</h3>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        </section>
      )}
    </footer>
  )
}
