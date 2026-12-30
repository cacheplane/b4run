import { describe, expect, it } from "vitest"
import { APP_SEO_PAGE } from "../seo/registry"
import * as appImage from "./opengraph-image"

describe("Agent Workspace Open Graph image", () => {
  it("is the card the app page shares, under the page's own title", () => {
    expect(APP_SEO_PAGE.socialImage).toBe("/app/opengraph-image")
    expect(appImage.alt).toBe(APP_SEO_PAGE.title)
    expect("runtime" in appImage).toBe(false)
  })

  it("renders a 1200 by 630 PNG from local assets", async () => {
    const bytes = new Uint8Array(await appImage.default().arrayBuffer())
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    expect(view.getUint32(16)).toBe(appImage.size.width)
    expect(view.getUint32(20)).toBe(appImage.size.height)
  })
})
