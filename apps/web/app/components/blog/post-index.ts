import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import GithubSlugger from "github-slugger"
import matter from "gray-matter"
import readingTime from "reading-time"
import { webContentRoot } from "../../../lib/content-root"
import { COVERS, type Cover } from "./post-covers"

export const KNOWN_TAGS = ["philosophy", "typescript", "agents", "releases", "patterns"] as const

export type KnownTag = (typeof KNOWN_TAGS)[number]

export interface Author {
  readonly name: string
  readonly avatar: string
  readonly url: string
  readonly role: string
  readonly bio: string
  readonly links: readonly { readonly label: string; readonly href: string }[]
}

export const AUTHORS: Readonly<Record<string, Author>> & { readonly brian: Author } = {
  brian: {
    name: "Brian Love",
    avatar: "/brand/brian.jpg",
    url: "https://github.com/blove",
    role: "Founder, B4.run",
    bio: "Brian builds B4.run, a TypeScript framework for agents.",
    links: [
      { label: "GitHub", href: "https://github.com/blove" },
      { label: "LinkedIn", href: "https://www.linkedin.com/in/blove" },
      { label: "X", href: "https://x.com/blovedev" },
    ],
  },
}

export type AuthorId = keyof typeof AUTHORS

export type PostType = "post" | "release"

const POST_KINDS = ["release", "explainer", "tutorial"] as const

export type PostKind = (typeof POST_KINDS)[number]

/** Where a post sends the reader when they finish it. */
export interface NextStep {
  readonly label: string
  readonly href: string
}

export interface PostSection {
  /** The id `rehype-slug` gives the heading on the page. */
  readonly id: string
  readonly text: string
}

export interface Post {
  readonly slug: string
  readonly title: string
  readonly description: string
  readonly date: string
  /** Frontmatter `updated`: the day of a real correction, for the page and for crawlers. */
  readonly updated?: string
  readonly tags: readonly string[]
  readonly type: PostType
  /** Frontmatter `kind`, else "release" for a release and "explainer" for any other post. */
  readonly kind: PostKind
  readonly version?: string
  readonly author: AuthorId
  readonly ogImage?: string
  /** A picture of the work, for feeds and link previews that shouldn't repeat the title:
   *  frontmatter `image`, else the post's first image. */
  readonly image?: string
  /** Frontmatter `cover`. Read it through `coverFor`, which picks one when it is unset. */
  readonly cover?: Cover
  readonly next?: NextStep
  /** Key of the figure shown above the post's text. */
  readonly leadFigure?: string
  /** The text's H2s, in order: what its contents lists. */
  readonly sections: readonly PostSection[]
  readonly draft: boolean
  readonly readingTimeMinutes: number
  /** Original MDX filename (e.g. "2026-05-12-why-we-built-b4.mdx").
   *  Source of truth for locating the file — do not reconstruct from date/slug. */
  readonly sourceFile: string
}

const DATE_PREFIX = /^\d{4}-\d{2}-\d{2}-/
const BLOG_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

function slugFromFilename(filename: string): string {
  return filename.replace(/\.mdx?$/, "").replace(DATE_PREFIX, "")
}

interface Frontmatter {
  title: string
  description: string
  date: string | Date
  updated?: string | Date
  tags?: string[]
  type?: PostType
  kind?: unknown
  version?: string
  author?: AuthorId
  ogImage?: string
  image?: string
  cover?: unknown
  next?: unknown
  leadFigure?: unknown
  draft?: boolean
  slug?: unknown
}

const MARKDOWN_IMAGE = /!\[[^\]]*\]\(\s*<?([^\s)>]+)>?(?:\s+"[^"]*")?\s*\)/
const IMG_TAG_SRC = /<img\b[^>]*\ssrc=["']([^"']+)["']/i

/** The first image in a post's body, as Markdown `![]()` or an `<img>` tag, whichever comes first. */
function firstImage(content: string): string | undefined {
  const md = MARKDOWN_IMAGE.exec(content)
  const tag = IMG_TAG_SRC.exec(content)
  if (md && (!tag || md.index < tag.index)) return md[1]
  return tag?.[1]
}

const CODE_FENCE = /^[ \t]*(`{3,}|~{3,}).*\n[\s\S]*?^[ \t]*\1/gm

const HEADING = /^(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/gm

/** A heading's text as the page shows it: code, links and emphasis without their marks. */
function headingText(markdown: string): string {
  return markdown
    .split(/(`[^`]+`)/)
    .map((part) =>
      part.startsWith("`")
        ? part.slice(1, -1)
        : part.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/(\*{1,3}|\b_|_\b)/g, ""),
    )
    .join("")
}

/**
 * The H2s of a post's body, with the ids the page gives them, so its contents
 * can be rendered on the server. Every heading takes its turn with the slugger,
 * as in `rehype-slug`: an H3 with the same words changes the id of a later H2.
 */
export function postSections(content: string): readonly PostSection[] {
  const slugger = new GithubSlugger()
  return [...content.replace(CODE_FENCE, "").matchAll(HEADING)].flatMap(
    ([, marks = "", markdown = ""]) => {
      const text = headingText(markdown)
      const id = slugger.slug(text)
      return marks.length === 2 ? [{ id, text }] : []
    },
  )
}

/** gray-matter parses YAML date scalars as JS Date objects; normalise to YYYY-MM-DD. */
function toDay(date: string | Date): string {
  return date instanceof Date ? date.toISOString().slice(0, 10) : String(date).slice(0, 10)
}

function parseOneOf<T extends string>(
  filename: string,
  field: string,
  allowed: readonly T[],
  value: unknown,
): T {
  const match = allowed.find((option) => option === value)
  if (match === undefined) {
    throw new Error(`Post ${filename} has an invalid "${field}" (use ${allowed.join(", ")})`)
  }
  return match
}

function parseNext(filename: string, value: unknown): NextStep {
  const { label, href } = (value ?? {}) as { label?: unknown; href?: unknown }
  if (typeof label !== "string" || !label || typeof href !== "string" || !href) {
    throw new Error(`Post ${filename} has a "next" without both a label and an href`)
  }
  return { label, href }
}

function parsePost(filename: string, raw: string): Post {
  const { data, content } = matter(raw)
  const fm = data as Frontmatter

  if (!fm.title || !fm.description || !fm.date || !fm.author) {
    throw new Error(
      `Post ${filename} is missing required frontmatter (title/description/date/author)`,
    )
  }

  const type: PostType = fm.type ?? "post"
  const rawTags = (fm.tags ?? []).map((t) => t.toLowerCase())
  const tags =
    type === "release" && !rawTags.includes("releases") ? [...rawTags, "releases"] : rawTags

  // Warn (don't fail) on unknown tags so experimentation isn't blocked
  for (const tag of tags) {
    if (!(KNOWN_TAGS as readonly string[]).includes(tag)) {
      console.warn(`[blog] Unknown tag "${tag}" in ${filename}. Add to KNOWN_TAGS if intentional.`)
    }
  }

  const defaultKind: PostKind = type === "release" ? "release" : "explainer"
  const kind =
    fm.kind === undefined ? defaultKind : parseOneOf(filename, "kind", POST_KINDS, fm.kind)
  const cover = fm.cover === undefined ? undefined : parseOneOf(filename, "cover", COVERS, fm.cover)
  const next = fm.next === undefined ? undefined : parseNext(filename, fm.next)
  const { leadFigure } = fm
  if (leadFigure !== undefined && (typeof leadFigure !== "string" || !leadFigure)) {
    throw new Error(`Post ${filename} has a "leadFigure" that is not the name of a figure`)
  }

  if ((type === "release" || kind === "release") && !fm.version) {
    throw new Error(`Release post ${filename} is missing required "version" frontmatter`)
  }

  const slug = Object.hasOwn(fm, "slug") ? fm.slug : slugFromFilename(filename)
  if (typeof slug !== "string" || !BLOG_SLUG_PATTERN.test(slug)) {
    throw new Error(`Post ${filename} has an invalid slug`)
  }

  const dateStr = toDay(fm.date)
  const updated = fm.updated ? toDay(fm.updated) : undefined
  if (updated !== undefined && !(updated > dateStr)) {
    throw new Error(`Post ${filename} has an "updated" date that is not after its "date"`)
  }

  const stats = readingTime(content)
  const image = fm.image ?? firstImage(content)
  return {
    slug,
    title: fm.title,
    description: fm.description,
    date: dateStr,
    ...(updated !== undefined && { updated }),
    tags,
    type,
    kind,
    ...(fm.version !== undefined && { version: fm.version }),
    author: fm.author,
    ...(fm.ogImage !== undefined && { ogImage: fm.ogImage }),
    ...(image !== undefined && { image }),
    ...(cover !== undefined && { cover }),
    ...(next !== undefined && { next }),
    ...(leadFigure !== undefined && { leadFigure }),
    sections: postSections(content),
    draft: fm.draft === true,
    readingTimeMinutes: Math.max(1, Math.round(stats.minutes)),
    sourceFile: filename,
  }
}

export function selectVisiblePosts(posts: readonly Post[], currentDate: string): Post[] {
  return posts.filter((post) => !post.draft && post.date <= currentDate)
}

function countPostTags(posts: readonly Post[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const post of posts) {
    for (const tag of post.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1)
  }
  return counts
}

export function collectPostTags(posts: readonly Post[]): string[] {
  const counts = countPostTags(posts)
  return [...counts].sort((left, right) => right[1] - left[1]).map(([tag]) => tag)
}

export function loadPostsFromDir(
  dir: string,
  opts: { currentDate?: string; includeDrafts: boolean },
): Post[] {
  const files = readdirSync(dir).filter((f) => f.endsWith(".mdx"))
  const posts = files.map((f) => parsePost(f, readFileSync(join(dir, f), "utf8")))
  const currentDate = opts.currentDate ?? new Date().toISOString().slice(0, 10)
  const visible = opts.includeDrafts ? posts : selectVisiblePosts(posts, currentDate)
  return visible.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
}

const CONTENT_DIR = join(webContentRoot(), "blog")

let authoredCache: Post[] | null = null

export function getAuthoredPosts(): readonly Post[] {
  if (authoredCache) return authoredCache
  authoredCache = loadPostsFromDir(CONTENT_DIR, { includeDrafts: true })
  return authoredCache
}

let cache: readonly Post[] | null = null

function loadAll(): readonly Post[] {
  if (cache) return cache
  const authoredPosts = getAuthoredPosts()
  cache =
    process.env.NODE_ENV === "production"
      ? selectVisiblePosts(authoredPosts, new Date().toISOString().slice(0, 10))
      : authoredPosts
  return cache
}

export function getAllPosts(): readonly Post[] {
  return loadAll()
}

export function getPost(slug: string): Post | null {
  return loadAll().find((p) => p.slug === slug) ?? null
}

export function getPostsByTag(tag: string): readonly Post[] {
  return loadAll().filter((p) => p.tags.includes(tag))
}

export function getAllTags(): readonly { tag: string; count: number }[] {
  const posts = loadAll()
  const counts = countPostTags(posts)
  return collectPostTags(posts).map((tag) => ({
    tag,
    count: counts.get(tag) ?? 0,
  }))
}

export function getRelatedPosts(slug: string, limit = 3): readonly Post[] {
  const current = getPost(slug)
  if (!current) return []
  const others = loadAll().filter((p) => p.slug !== slug)
  const scored = others.map((p) => ({
    post: p,
    score: p.tags.filter((t) => current.tags.includes(t)).length,
  }))
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    return a.post.date < b.post.date ? 1 : -1
  })
  return scored.slice(0, limit).map((s) => s.post)
}

export function getFeaturedPost(): Post | null {
  return loadAll().find((p) => p.type === "post") ?? null
}
