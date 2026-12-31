import type { Metadata } from "next"
import {
  AUTHORS,
  collectPostTags,
  getAuthoredPosts,
  type Post,
  selectVisiblePosts,
} from "../components/blog/post-index"
import { type DocsPageHref, isApiPath } from "../components/docs/nav"
import { STATIC_LASTMOD } from "./lastmod"
import { ALL_DOCS_SEO_PAGES, requireValidLastModified, STATIC_SEO_PAGES } from "./registry"
import {
  docsSocialImage,
  SOCIAL_CARD,
  SOCIAL_IMAGE,
  SOCIAL_IMAGE_SIZE,
  SOCIAL_SITE_NAME,
} from "./social"
import type {
  BlogPostingSeoPage,
  CollectionPageSeoPage,
  SeoPage,
  TechArticleSeoPage,
} from "./types"

const SITE_URL = "https://b4.run"
const BLOG_INDEX_DESCRIPTION =
  "Notes from building B4.run: releases, how the framework works, and what we learned building agents with it."

export function resolveStaticSeoPage(path: DocsPageHref): TechArticleSeoPage
export function resolveStaticSeoPage(path: string): SeoPage | undefined
export function resolveStaticSeoPage(path: string): SeoPage | undefined {
  return STATIC_SEO_PAGES[path]
}

export function resolveApiSeoPage(path: string): TechArticleSeoPage | undefined {
  return isApiPath(path) ? ALL_DOCS_SEO_PAGES[path] : undefined
}

export function resolveBlogIndexSeoPage(): CollectionPageSeoPage {
  const path = "/blog"
  return {
    path,
    canonical: `${SITE_URL}${path}`,
    title: "Blog",
    description: BLOG_INDEX_DESCRIPTION,
    kind: "CollectionPage",
    routeKind: "blog-index",
    breadcrumbs: [{ label: "Home", href: "/" }, { label: "Blog" }],
    lastModified: requireValidLastModified(STATIC_LASTMOD, path),
    alternateTypes: { "application/rss+xml": "/blog/rss.xml" },
  }
}

function tagDescription(tag: string, posts: readonly Post[]): string {
  const noun = posts.length === 1 ? "post" : "posts"
  const withTitles = `Read ${posts.length} B4.run blog ${noun} tagged "${tag}": ${posts
    .map((post) => post.title)
    .join("; ")}.`
  if (withTitles.length <= 155) return withTitles

  return `Read ${posts.length} published B4.run blog ${noun} tagged "${tag}", selected from the current production-visible article collection.`
}

export function resolveBlogTagSeoPage(tag: string, posts: readonly Post[]): CollectionPageSeoPage {
  if (posts.length === 0) throw new Error(`Cannot resolve an empty blog tag page: ${tag}`)

  const path = `/blog/tags/${tag}`
  const title = `Posts tagged ${tag}`
  return {
    path,
    canonical: `${SITE_URL}${path}`,
    title,
    description: tagDescription(tag, posts),
    kind: "CollectionPage",
    routeKind: "blog-tag",
    breadcrumbs: [{ label: "Home", href: "/" }, { label: "Blog", href: "/blog" }, { label: title }],
    lastModified: requireValidLastModified(STATIC_LASTMOD, path),
  }
}

export function resolveBlogSeoPage(post: Post): BlogPostingSeoPage {
  const path = `/blog/${post.slug}`
  const author = AUTHORS[post.author]
  if (!author) throw new Error(`Unknown blog author: ${post.author}`)

  return {
    path,
    canonical: `${SITE_URL}${path}`,
    title: post.title,
    description: post.description,
    kind: "BlogPosting",
    routeKind: "blog-post",
    breadcrumbs: [
      { label: "Home", href: "/" },
      { label: "Blog", href: "/blog" },
      { label: post.title },
    ],
    lastModified: new Date(`${post.updated ?? post.date}T00:00:00Z`).toISOString(),
    datePublished: post.date,
    author,
    ...(post.ogImage !== undefined ? { socialImage: post.ogImage } : {}),
  }
}

export function buildSeoPageInventory(
  posts: readonly Post[],
  currentDate = new Date().toISOString().slice(0, 10),
): readonly SeoPage[] {
  const home = resolveStaticSeoPage("/")
  if (!home) throw new Error("Homepage SEO page is not registered")
  const app = resolveStaticSeoPage("/app")
  if (!app) throw new Error("Agent Workspace SEO page is not registered")
  const framework = resolveStaticSeoPage("/framework")
  if (!framework) throw new Error("Framework SEO page is not registered")
  const privacy = resolveStaticSeoPage("/privacy")
  if (!privacy) throw new Error("Privacy SEO page is not registered")
  const updates = resolveStaticSeoPage("/updates")
  if (!updates) throw new Error("Updates SEO page is not registered")
  const docsHome = resolveStaticSeoPage("/docs")
  if (!docsHome) throw new Error("Docs entrance SEO page is not registered")
  const visiblePosts = selectVisiblePosts(posts, currentDate)

  return [
    home,
    app,
    framework,
    docsHome,
    resolveBlogIndexSeoPage(),
    privacy,
    updates,
    ...Object.values(ALL_DOCS_SEO_PAGES),
    ...visiblePosts.map(resolveBlogSeoPage),
    ...collectPostTags(visiblePosts).map((tag) =>
      resolveBlogTagSeoPage(
        tag,
        visiblePosts.filter((post) => post.tags.includes(tag)),
      ),
    ),
  ]
}

export function resolveProductionSeoPages(
  currentDate = new Date().toISOString().slice(0, 10),
): readonly SeoPage[] {
  return buildSeoPageInventory(getAuthoredPosts(), currentDate)
}

export function toMetadata(page: SeoPage | undefined): Metadata {
  if (!page) return {}

  const images =
    page.socialImage !== undefined
      ? // A bare URL would drop the size and the alt text from the tags.
        [{ url: page.socialImage, ...SOCIAL_IMAGE_SIZE, alt: page.socialImageAlt ?? page.title }]
      : page.kind === "BlogPosting"
        ? undefined
        : page.kind === "TechArticle"
          ? [docsSocialImage(page)]
          : [SOCIAL_IMAGE]
  const articleFields =
    page.kind === "BlogPosting"
      ? {
          publishedTime: page.datePublished,
          ...(page.lastModified.slice(0, 10) !== page.datePublished
            ? { modifiedTime: page.lastModified }
            : {}),
          authors: [page.author.name],
        }
      : {}

  return {
    title: page.kind === "WebPage" ? { absolute: page.title } : page.title,
    description: page.description,
    alternates: {
      canonical: page.canonical,
      ...(page.alternateTypes !== undefined ? { types: page.alternateTypes } : {}),
    },
    openGraph: {
      type: page.kind === "CollectionPage" || page.kind === "WebPage" ? "website" : "article",
      url: page.canonical,
      siteName: SOCIAL_SITE_NAME,
      title: page.title,
      description: page.description,
      ...(images !== undefined ? { images } : {}),
      ...articleFields,
    },
    twitter: {
      card: SOCIAL_CARD,
      title: page.title,
      description: page.description,
      ...(images !== undefined ? { images } : {}),
    },
  }
}
