import type { MDXComponents } from "mdx/types"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import type { ComponentType, ImgHTMLAttributes, ReactNode } from "react"
import { BlogCta } from "../../components/blog/BlogCta"
import styles from "../../components/blog/blog.module.css"
import { blogMdxComponents } from "../../components/blog/figures/blog-mdx-components"
import { leadFigureFor } from "../../components/blog/figures/lead-figures"
import { PostContents } from "../../components/blog/PostContents"
import { PostEnd } from "../../components/blog/PostEnd"
import { PostHeader } from "../../components/blog/PostHeader"
import { PostImage } from "../../components/blog/PostImage"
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
  // The literal extension keeps the bundler to posts: it compiles every file the
  // pattern matches, and the folder also holds AGENTS.md.
  const mod = (await import(
    `../../../content/blog/${post.sourceFile.replace(/\.mdx$/, "")}.mdx`
  )) as {
    default: ComponentType<{ readonly components?: MDXComponents }>
  }
  const MdxContent = mod.default
  const seoPage = resolveBlogSeoPage(post)
  const LeadFigure = leadFigureFor(post)
  const hasSections = post.sections.length > 0

  // The header shows the description. A post that opens by repeating it word
  // for word would say it twice in a row, so that paragraph is left out.
  const components: MDXComponents = {
    ...blogMdxComponents,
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
            {LeadFigure && (
              <div className={styles.lead}>
                <LeadFigure />
              </div>
            )}
            <div className={styles.columns} {...(hasSections ? {} : { "data-rail": "none" })}>
              {hasSections && (
                <div data-rail="toc" className={styles.rail}>
                  <PostContents sections={post.sections} />
                </div>
              )}
              <div className={styles.article}>
                <article className="prose-b4">
                  {hasSections && <MobileDocsTOC sections={post.sections} />}
                  <MdxContent components={components} />
                </article>
                <PostEnd post={post} related={getRelatedPosts(post.slug)} />
              </div>
            </div>
          </div>
        </div>
        <div data-ui="section" className="pt-0">
          <div data-ui="container">
            <BlogCta rank="h2" />
          </div>
        </div>
      </main>
    </>
  )
}
