import { readFileSync } from "node:fs"
import { join } from "node:path"
import { notFound } from "next/navigation"
import { ImageResponse } from "next/og"
import { webContentRoot } from "../../../lib/content-root"
import { COLOR } from "../../../lib/design-tokens"
import { type CoverPalette, coverMotif } from "../../components/blog/PostCover"
import { coverFor } from "../../components/blog/post-covers"
import { formatPostDate, postAuthor, postKind } from "../../components/blog/post-format"
import {
  AUTHORS,
  getAuthoredPosts,
  type Post,
  selectVisiblePosts,
} from "../../components/blog/post-index"

// Assets sit beside the content root in both the site build and test workspace.
const publicRoot = join(webContentRoot(), "..", "public")
const assetRoot = join(publicRoot, "brand", "identity")
const font = readFileSync(join(assetRoot, "fonts", "HankenGrotesk-600.ttf"))
const wordmark = `data:image/svg+xml;base64,${readFileSync(join(assetRoot, "logos", "wordmark-ink.svg")).toString("base64")}`
// A new author's photo also goes in next.config.ts, under outputFileTracingIncludes.
const photos = new Map(
  Object.values(AUTHORS).map(({ avatar }) => [
    avatar,
    `data:image/jpeg;base64,${readFileSync(join(publicRoot, avatar)).toString("base64")}`,
  ]),
)

const COVER_PALETTE: CoverPalette = {
  ink: COLOR.ink,
  panel: COLOR.panel,
  surface: COLOR.surface,
  relay: COLOR.relay,
  tint: COLOR["relay-tint"],
}

export const contentType = "image/png"
export const size = { width: 1200, height: 630 }
export const alt = "B4.run blog post title, author, type, and publication date"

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

type BlogImageContent = Pick<
  Post,
  "slug" | "title" | "date" | "kind" | "version" | "author" | "cover"
>

export function titleFontSize(title: string): number {
  if (title.length <= 48) return 84
  if (title.length <= 72) return 74
  if (title.length <= 110) return 64
  return 54
}

/** The cover in the top corner beside the wordmark, the title, then the author and the date. */
export function blogImageCard(post: BlogImageContent) {
  const author = postAuthor(post)
  const cover = coverFor(post)

  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        paddingBottom: 44,
        background: COLOR.page,
        color: COLOR.ink,
        fontFamily: "Hanken Grotesk",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between" }}>
        {/* biome-ignore lint/performance/noImgElement: ImageResponse renders the supplied vector wordmark. */}
        <img
          src={wordmark}
          width={190}
          height={42}
          alt="b4.run"
          style={{ margin: "60px 0 0 72px" }}
        />
        <div
          style={{
            display: "flex",
            width: 416,
            height: 156,
            borderBottomLeftRadius: 28,
            overflow: "hidden",
          }}
        >
          <svg width="416" height="156" viewBox="0 0 320 120" aria-hidden="true" data-cover={cover}>
            {coverMotif(cover, COVER_PALETTE)}
          </svg>
        </div>
      </div>
      <div
        style={{
          display: "flex",
          margin: "0 72px",
          fontSize: titleFontSize(post.title),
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
          margin: "0 72px",
          borderTop: `1px solid ${COLOR.rule}`,
          paddingTop: 20,
          fontSize: 24,
          color: COLOR["ink-muted"],
        }}
      >
        <div style={{ display: "flex", alignItems: "center" }}>
          {/* biome-ignore lint/performance/noImgElement: ImageResponse renders the embedded photo. */}
          <img
            src={photos.get(author.avatar)}
            width={48}
            height={48}
            alt=""
            style={{ borderRadius: "50%", objectFit: "cover" }}
          />
          <span style={{ marginLeft: 16, color: COLOR.ink }}>{author.name}</span>
          <span style={{ marginLeft: 16 }}>{author.role}</span>
        </div>
        <span>{`${postKind(post)} · ${formatPostDate(post.date)}`}</span>
      </div>
    </div>
  )
}

export function renderBlogImage(post: BlogImageContent) {
  return new ImageResponse(blogImageCard(post), {
    ...size,
    fonts: [{ name: "Hanken Grotesk", data: font, weight: 600, style: "normal" }],
  })
}

export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const post = visiblePosts(new Date().toISOString().slice(0, 10)).find(
    (candidate) => candidate.slug === slug,
  )
  if (!post) notFound()

  return renderBlogImage(post)
}
