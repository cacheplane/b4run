import { readdirSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { POST_IMAGE_SIZES, PostImage } from "./PostImage"

const webRoot = resolve(__dirname, "../../..")
const posts = join(webRoot, "content/blog")

/** Every local image embedded in a post. */
const embedded = readdirSync(posts)
  .filter((name) => name.endsWith(".mdx"))
  .flatMap((name) =>
    [...readFileSync(join(posts, name), "utf8").matchAll(/!\[[^\]]*\]\((\/[^\s)]+)\)/g)].map(
      (m) => m[1] as string,
    ),
  )

/** Width and height from a lossy (VP8) WebP header, the format posts use. */
function webpSize(path: string): [number, number] {
  const bytes = readFileSync(path)
  expect(bytes.toString("latin1", 8, 16), path).toBe("WEBPVP8 ")
  return [bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff]
}

describe("post images", () => {
  it("records the real size of every image a post embeds, and no others", () => {
    expect(embedded.length).toBeGreaterThan(2)
    expect(Object.keys(POST_IMAGE_SIZES).sort()).toEqual([...new Set(embedded)].sort())
    for (const [src, size] of Object.entries(POST_IMAGE_SIZES))
      expect(webpSize(join(webRoot, "public", src)), src).toEqual(size)
  })

  it("reserves the room and defers every image but the first", () => {
    const [src, other] = Object.keys(POST_IMAGE_SIZES) as [string, string]
    const later = renderToStaticMarkup(<PostImage src={src} alt="A run" first={other} />)
    expect(later).toContain('width="1600" height="1000"')
    expect(later).toContain('loading="lazy"')
    expect(later).toContain('decoding="async"')
    expect(later).toContain('alt="A run"')
    expect(renderToStaticMarkup(<PostImage src={src} alt="" first={src} />)).not.toContain("lazy")
  })
})
