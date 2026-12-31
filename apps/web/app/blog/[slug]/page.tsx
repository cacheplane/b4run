import type { MDXComponents } from "mdx/types"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import type { ComponentType, ImgHTMLAttributes, ReactNode } from "react"
import { BlogCta } from "../../components/blog/BlogCta"
import styles from "../../components/blog/blog.module.css"
import { PostCard } from "../../components/blog/PostCard"
import { PostContents } from "../../components/blog/PostContents"
import { PostHeader } from "../../components/blog/PostHeader"
import { PostImage } from "../../components/blog/PostImage"
import { PostPrevNext } from "../../components/blog/PostPrevNext"
import { getAllPosts, getPost, getRelatedPosts } from "../../components/blog/post-index"
import { MobileDocsTOC } from "../../components/docs/MobileDocsTOC"
import { JsonLd } from "../../seo/JsonLd"
import { resolveBlogSeoPage, toMetadata } from "../../seo/resolve"
import { blogPostingJsonLd, breadcrumbJsonLd } from "../../seo/structured-data"

interface PageProps {
  readonly params: Promise<{ slug: string }>
}

export function generateStaticParams() {
  return getAllPosts().map((p) => ({ slug: p.slug }))
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params
  const post = getPost(slug)
  if (!post) return {}
  return toMetadata(resolveBlogSeoPage(post))
}

export default async function BlogPostPage({ params }: PageProps) {
  const { slug } = await params
  const post = getPost(slug)
  if (!post) notFound()

  // Dynamic import resolves at build time because generateStaticParams enumerates slugs.
  // post.sourceFile is the on-disk filename — authoritative even if frontmatter date drifts.
  const mod = (await import(`../../../content/blog/${post.sourceFile}`)) as {
    default: ComponentType<{ readonly components?: MDXComponents }>
  }
  const MdxContent = mod.default
  const seoPage = resolveBlogSeoPage(post)

  // The neighbours are linked under the article already.
  const posts = getAllPosts()
  const index = posts.findIndex((p) => p.slug === post.slug)
  const neighbours = new Set([posts[index - 1]?.slug, posts[index + 1]?.slug])
  const related = getRelatedPosts(post.slug, posts.length)
    .filter((p) => !neighbours.has(p.slug))
    .slice(0, 3)

  // The header shows the description. A post that opens by repeating it word
  // for word would say it twice in a row, so that paragraph is left out.
  const components = {
    p: ({ children }: { readonly children?: ReactNode }) =>
      children === post.description ? null : <p>{children}</p>,
    img: (props: ImgHTMLAttributes<HTMLImageElement>) => (
      <PostImage {...props} first={post.image} />
    ),
  }

  return (
    <>
      <JsonLd data={blogPostingJsonLd(seoPage)} />
      <JsonLd data={breadcrumbJsonLd(seoPage)} />
      <main id="content" tabIndex={-1}>
        <div className={styles.post}>
          <div data-ui="container">
            <PostHeader post={post} />
            {/* The lead figure (post.leadFigure) goes here, across both columns. */}
            <div className={styles.columns} {...(post.hasSections ? {} : { "data-rail": "none" })}>
              {post.hasSections && (
                <div data-rail="toc" className={styles.rail}>
                  <PostContents />
                </div>
              )}
              <div className={styles.article}>
                <article className="prose-b4">
                  {post.hasSections && <MobileDocsTOC maxLevel={2} />}
                  <MdxContent components={components} />
                </article>
                <PostPrevNext slug={post.slug} posts={posts} />
              </div>
            </div>
          </div>
        </div>
        {related.length > 0 && (
          <section data-ui="section" className="pt-0" aria-labelledby="related-title">
            <div data-ui="container">
              <h2 id="related-title" className="mb-6 text-h2">
                Related posts
              </h2>
              <ul className={styles.grid}>
                {related.map((p) => (
                  <li key={p.slug}>
                    <PostCard post={p} heading="h3" />
                  </li>
                ))}
              </ul>
            </div>
          </section>
        )}
        <div data-ui="section" className="pt-0">
          <div data-ui="container">
            <BlogCta rank="h2" />
          </div>
        </div>
      </main>
    </>
  )
}
