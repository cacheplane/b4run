import type { CtaId } from "../../lib/analytics/events"
import { formatPostDate } from "../blog/post-format"
import type { Post } from "../blog/post-index"
import { SiteLink } from "../ui/SiteLink"
import styles from "./framework.module.css"

export function Articles({
  posts,
  ctaIds = { article: "framework_article", all: "framework_all_articles" },
}: {
  readonly posts: readonly Post[]
  readonly ctaIds?: { readonly article: CtaId; readonly all: CtaId }
}) {
  return (
    <section data-ui="section" aria-labelledby="articles-title">
      <div data-ui="container" className={styles.split}>
        <div data-ui="section-heading">
          <h2 id="articles-title">Notes from building it.</h2>
          <p>Recent releases, and what we learned along the way.</p>
          <SiteLink href="/blog" data-ui="text-link" data-cta-id={ctaIds.all}>
            All articles
          </SiteLink>
        </div>
        <ul data-ui="rows" className={styles.articles}>
          {posts.map((post) => (
            <li key={post.slug}>
              <h3>
                <SiteLink
                  href={`/blog/${encodeURIComponent(post.slug)}`}
                  data-cta-id={ctaIds.article}
                >
                  {post.title}
                </SiteLink>
              </h3>
              <p>{post.description}</p>
              <time dateTime={post.date}>{formatPostDate(post.date)}</time>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
