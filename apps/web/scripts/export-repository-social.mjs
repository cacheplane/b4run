import { readFile, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../../../", import.meta.url))
const fontDir = resolve(root, "apps/web/public/brand/identity/fonts")
const output = resolve(root, "docs/brand/b4-repository-social")
const logo = await readFile(
  resolve(root, "apps/web/public/brand/identity/logos/wordmark-ink.svg"),
  "utf8",
)
const logoBody = logo.slice(logo.indexOf(">") + 1, logo.lastIndexOf("</svg>"))
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="640" viewBox="0 0 1280 640" role="img" aria-labelledby="title desc">
<title id="title">B4.run: Ridiculous speed. Readable code.</title>
<desc id="desc">An agent framework, the way I'd build it. Repository social card.</desc>
<rect width="1280" height="640" fill="#ffffff"/>
<svg x="72" y="56" width="194" height="43" viewBox="-5 -5 522 115">${logoBody}</svg>
<g font-family="Hanken Grotesk, sans-serif" font-weight="600" fill="#111111">
<text x="72" y="270" font-size="88" letter-spacing="-4">Ridiculous speed.</text>
<text x="72" y="365" font-size="88" letter-spacing="-4">Readable code.</text>
<text x="72" y="556" font-size="24">An agent framework, the way I'd build it.</text>
<text x="1208" y="556" font-size="24" text-anchor="end" fill="#5d5d5d">b4.run</text>
</g>
<circle cx="1124" cy="280" r="54" fill="#b4ce37"/>
<path d="M72 510H1208" stroke="#e8e8e8"/>
</svg>\n`
{
  await writeFile(`${output}.svg`, svg)
  // The PNG comes from the renderer the site's own cards use, which embeds the
  // checked-in font. Rasterizing the SVG picks up whichever fonts the machine has.
  const { ImageResponse } = await import("next/og.js")
  const { createElement: h } = await import("react")
  const font = await readFile(join(fontDir, "HankenGrotesk-600.ttf"))
  const wordmark = `data:image/svg+xml;base64,${Buffer.from(logo).toString("base64")}`
  const between = { display: "flex", alignItems: "center", justifyContent: "space-between" }
  const card = h(
    "div",
    {
      style: {
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: "56px 72px 64px",
        background: "#ffffff",
        color: "#111111",
        fontFamily: "Hanken Grotesk",
      },
    },
    h("img", { src: wordmark, width: 194, height: 43 }),
    h(
      "div",
      { style: between },
      h(
        "div",
        {
          style: {
            display: "flex",
            flexDirection: "column",
            fontSize: 96,
            lineHeight: 1.04,
            letterSpacing: "-0.035em",
          },
        },
        h("span", null, "Ridiculous speed."),
        h("span", null, "Readable code."),
      ),
      h("div", { style: { width: 108, height: 108, borderRadius: 54, background: "#b4ce37" } }),
    ),
    h(
      "div",
      { style: { ...between, borderTop: "1px solid #e8e8e8", paddingTop: 24, fontSize: 24 } },
      h("span", null, "An agent framework, the way I'd build it."),
      h("span", { style: { color: "#5d5d5d" } }, "b4.run"),
    ),
  )
  const image = new ImageResponse(card, {
    width: 1280,
    height: 640,
    fonts: [{ name: "Hanken Grotesk", data: font, weight: 600, style: "normal" }],
  })
  await writeFile(`${output}.png`, Buffer.from(await image.arrayBuffer()))
  console.log("Wrote docs/brand/b4-repository-social.svg and .png (1280×640)")
}
