import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { BlogCta } from "../../../components/blog/BlogCta"
import styles from "../../../components/blog/blog.module.css"
import { PostCard } from "../../../components/blog/PostCard"
import { getAllTags, getPostsByTag } from "../../../components/blog/post-index"
import { TagChips } from "../../../components/blog/TagChips"
import { JsonLd } from "../../../seo/JsonLd"
import { resolveBlogTagSeoPage, toMetadata } from "../../../seo/resolve"
import { breadcrumbJsonLd, collectionPageJsonLd } from "../../../seo/structured-data"

interface PageProps {
  readonly params: Promise<{ tag: string }>
}

export function generateStaticParams() {
  return getAllTags().map(({ tag }) => ({ tag }))
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { tag } = await params
  const posts = getPostsByTag(tag)
  return posts.length === 0 ? {} : toMetadata(resolveBlogTagSeoPage(tag, posts))
}

export default async function TagPage({ params }: PageProps) {
  const { tag } = await params
  const posts = getPostsByTag(tag)
  if (posts.length === 0) notFound()
  const allTags = getAllTags().map((t) => t.tag)
  const seoPage = resolveBlogTagSeoPage(tag, posts)

  return (
    <>
      <JsonLd data={collectionPageJsonLd(seoPage)} />
      <JsonLd data={breadcrumbJsonLd(seoPage)} />
      <main id="content" tabIndex={-1}>
        <section data-ui="section" aria-labelledby="blog-title">
          <div data-ui="container">
            <div data-ui="section-heading">
              <h1 id="blog-title">Posts tagged {tag}</h1>
            </div>
            <TagChips tags={allTags} activeTag={tag} />
            <ul className={styles.grid}>
              {posts.map((post) => (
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
