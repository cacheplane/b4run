import { BlogCta } from "../components/blog/BlogCta"
import styles from "../components/blog/blog.module.css"
import { FeaturedPostCard } from "../components/blog/FeaturedPostCard"
import { PostCard } from "../components/blog/PostCard"
import { getAllPosts, getAllTags, getFeaturedPost } from "../components/blog/post-index"
import { TagChips } from "../components/blog/TagChips"
import { JsonLd } from "../seo/JsonLd"
import { resolveBlogIndexSeoPage, toMetadata } from "../seo/resolve"
import { breadcrumbJsonLd, collectionPageJsonLd } from "../seo/structured-data"

const seoPage = resolveBlogIndexSeoPage()

export const metadata = toMetadata(seoPage)

export default function BlogIndexPage() {
  const all = getAllPosts()
  const featured = getFeaturedPost()
  const rest = featured ? all.filter((p) => p.slug !== featured.slug) : all
  const tags = getAllTags().map((t) => t.tag)

  return (
    <>
      <JsonLd data={collectionPageJsonLd(seoPage)} />
      <JsonLd data={breadcrumbJsonLd(seoPage)} />
      <main id="content" tabIndex={-1}>
        <section data-ui="section" aria-labelledby="blog-title">
          <div data-ui="container">
            <div data-ui="section-heading">
              <h1 id="blog-title">Notes on B4.run</h1>
              <p>
                Notes from building B4.run: releases, how the framework works, and what we learned
                building agents with it.
              </p>
            </div>
            <TagChips tags={tags} />
            {featured && <FeaturedPostCard post={featured} />}
            <ul className={styles.grid}>
              {rest.map((post) => (
                <li key={post.slug}>
                  <PostCard post={post} />
                </li>
              ))}
            </ul>
          </div>
        </section>
        <div data-ui="section">
          <div data-ui="container">
            <BlogCta />
          </div>
        </div>
      </main>
    </>
  )
}
