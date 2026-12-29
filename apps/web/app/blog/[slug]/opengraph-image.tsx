import { readFileSync } from "node:fs"
import { join } from "node:path"
import { notFound } from "next/navigation"
import { ImageResponse } from "next/og"
import { webContentRoot } from "../../../lib/content-root"
import { COLOR } from "../../../lib/design-tokens"
import { formatPostDate } from "../../components/blog/post-format"
import { getAuthoredPosts, selectVisiblePosts } from "../../components/blog/post-index"

// Assets sit beside the content root in both the site build and test workspace.
const assetRoot = join(webContentRoot(), "..", "public", "brand", "identity")
const font = readFileSync(join(assetRoot, "fonts", "HankenGrotesk-600.ttf"))
const wordmark = `data:image/svg+xml;base64,${readFileSync(join(assetRoot, "logos", "wordmark-ink.svg")).toString("base64")}`

export const contentType = "image/png"
export const size = { width: 1200, height: 630 }
export const alt = "B4.run blog post title, type, and publication date"

function visiblePosts(currentDate: string, posts = getAuthoredPosts()) {
  return selectVisiblePosts(posts, currentDate)
}

export function generateImageParamsForDate(currentDate: string, posts = getAuthoredPosts()) {
  return visiblePosts(currentDate, posts).map((post) => ({ slug: post.slug }))
}

export function generateImageParams() {
  return generateImageParamsForDate(new Date().toISOString().slice(0, 10))
}

// Next's metadata-route loader recognizes this export and prerenders the known slugs.
export function generateStaticParams() {
  return generateImageParams()
}

interface BlogImageContent {
  readonly title: string
  readonly date: string
  readonly type: "post" | "release"
  readonly version?: string
}

export function titleFontSize(title: string): number {
  if (title.length <= 48) return 84
  if (title.length <= 72) return 74
  if (title.length <= 110) return 64
  return 54
}

export function renderBlogImage(post: BlogImageContent) {
  const type = post.type === "release" ? `Release ${post.version}` : "Essay"
  const meta = `${type} · ${formatPostDate(post.date)}`
  const fontSize = titleFontSize(post.title)

  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: "60px 72px",
        background: COLOR.page,
        color: COLOR.ink,
        fontFamily: "Hanken Grotesk",
      }}
    >
      {/* biome-ignore lint/performance/noImgElement: ImageResponse renders the supplied vector wordmark. */}
      <img src={wordmark} width={190} height={42} alt="b4.run" />
      <div
        style={{
          display: "flex",
          fontSize,
          fontWeight: 600,
          lineHeight: 1.08,
          letterSpacing: "-0.035em",
          maxHeight: "350px",
          maxWidth: "1040px",
          wordBreak: "break-word",
          fontFamily: "Hanken Grotesk",
        }}
      >
        {post.title}
      </div>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          borderTop: `1px solid ${COLOR.rule}`,
          paddingTop: 24,
        }}
      >
        <span style={{ fontSize: 24, color: COLOR["ink-muted"] }}>{meta}</span>
        <div
          style={{
            width: 36,
            height: 36,
            borderRadius: "50%",
            background: COLOR.relay,
            display: "flex",
          }}
        />
      </div>
    </div>,
    { ...size, fonts: [{ name: "Hanken Grotesk", data: font, weight: 600, style: "normal" }] },
  )
}

export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const post = visiblePosts(new Date().toISOString().slice(0, 10)).find(
    (candidate) => candidate.slug === slug,
  )
  if (!post) notFound()

  return renderBlogImage(post)
}
