import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import * as siteImage from "./opengraph-image"
import { SOCIAL_IMAGE } from "./seo/social"

describe("site Open Graph image", () => {
  it("runs on Node so the build prerenders it instead of an edge function per request", () => {
    expect("runtime" in siteImage).toBe(false)
  })

  it("says the home page's tagline in Hanken Grotesk", () => {
    expect(siteImage.alt).toBe("B4.run: Dropbox for agents")
    expect(SOCIAL_IMAGE.alt).toBe(siteImage.alt)
    const source = readFileSync(resolve(__dirname, "opengraph-image.tsx"), "utf8")
    expect(source).toContain("HankenGrotesk-600.ttf")
    expect(source).not.toMatch(/Inter-|uppercase/)
  })

  it("draws the path an agent's folder takes, from the shared card", () => {
    const card = readFileSync(resolve(__dirname, "og/flow-card.ts"), "utf8")
    for (const stop of ["Agent folder", "Your hub", "LangSmith"]) expect(card).toContain(stop)
    // The repository card script loads this module in plain Node.
    expect(card.match(/^import .*$/gm)).toEqual([
      'import { createElement as h, type ReactElement } from "react"',
    ])
  })

  it("renders a 1200 by 630 PNG from local assets", async () => {
    const response = siteImage.default()
    const bytes = new Uint8Array(await response.arrayBuffer())
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

    expect(response.headers.get("content-type")).toMatch(/^image\/png(?:;|$)/)
    expect(view.getUint32(16)).toBe(siteImage.size.width)
    expect(view.getUint32(20)).toBe(siteImage.size.height)
  })
})
