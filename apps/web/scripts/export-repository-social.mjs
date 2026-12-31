import { readFile, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../../../", import.meta.url))
const fontDir = resolve(root, "apps/web/public/brand/identity/fonts")
const output = resolve(root, "docs/brand/b4-repository-social")
const media = resolve(root, "apps/web/public/media/app")
const uri = async (type, path) => `data:${type};base64,${(await readFile(path)).toString("base64")}`

// The repository card is the home page's link-preview card at GitHub's size.
// Node loads the TypeScript module directly; it uses only erasable syntax.
const { ImageResponse } = await import("next/og.js")
const { flowCard } = await import("../app/og/flow-card.ts")
const { COLOR } = await import("../lib/design-tokens.ts")
const size = { width: 1280, height: 640 }
const image = new ImageResponse(
  flowCard(size, {
    color: COLOR,
    wordmark: await uri(
      "image/svg+xml",
      resolve(root, "apps/web/public/brand/identity/logos/wordmark-ink.svg"),
    ),
    mac: await uri("image/png", join(media, "mac-clip-together.png")),
    phone: await uri("image/png", join(media, "iphone-threads.png")),
  }),
  {
    ...size,
    fonts: [
      {
        name: "Hanken Grotesk",
        data: await readFile(join(fontDir, "HankenGrotesk-600.ttf")),
        weight: 600,
        style: "normal",
      },
    ],
  },
)
await writeFile(`${output}.png`, Buffer.from(await image.arrayBuffer()))
console.log("Wrote docs/brand/b4-repository-social.png (1280×640)")
