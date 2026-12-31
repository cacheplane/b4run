import { readFileSync } from "node:fs"
import { join } from "node:path"
import { ImageResponse } from "next/og"
import { webContentRoot } from "../lib/content-root"
import { COLOR } from "../lib/design-tokens"
import { flowCard } from "./og/flow-card"

// Node, not edge: the image has no params, so Next prerenders it at build and
// the CDN serves the PNG instead of running a function per request.
const assets = join(webContentRoot(), "..", "public")
const font = readFileSync(join(assets, "brand", "identity", "fonts", "HankenGrotesk-600.ttf"))
const uri = (type: string, ...path: string[]) =>
  `data:${type};base64,${readFileSync(join(assets, ...path)).toString("base64")}`

export const size = { width: 1200, height: 630 }
export const contentType = "image/png"
export const alt = "B4.run: Dropbox for agents"

export default function OG() {
  return new ImageResponse(
    flowCard(size, {
      color: COLOR,
      // The supplied wordmark and the site's own screenshots, so the card needs no network.
      wordmark: uri("image/svg+xml", "brand", "identity", "logos", "wordmark-ink.svg"),
      mac: uri("image/png", "media", "app", "mac-clip-together.png"),
      phone: uri("image/png", "media", "app", "iphone-threads.png"),
    }),
    {
      ...size,
      fonts: [{ name: "Hanken Grotesk", data: font, weight: 600, style: "normal" }],
    },
  )
}
