import { readFileSync } from "node:fs"
import { join } from "node:path"
import { ImageResponse } from "next/og"
import { webContentRoot } from "../../lib/content-root"
import { COLOR } from "../../lib/design-tokens"

// Node, not edge: the image has no params, so Next prerenders it at build and
// the CDN serves the PNG instead of running a function per request.
const identity = join(webContentRoot(), "..", "public", "brand", "identity")
const font = readFileSync(join(identity, "fonts", "HankenGrotesk-600.ttf"))
// The supplied wordmark, read from the identity kit so the card needs no network.
const wordmark = `data:image/svg+xml;base64,${readFileSync(join(identity, "logos", "wordmark-ink.svg")).toString("base64")}`

export const size = { width: 1200, height: 630 }
export const contentType = "image/png"
export const alt = "Agent Workspace: one Mac app for all your agents"

const AGENTS = ["Codex", "Claude Code", "Your B4 agents"] as const

export default function OG() {
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        background: COLOR.page,
        color: COLOR.ink,
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: "60px 72px",
        fontFamily: "Hanken Grotesk",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        {/* biome-ignore lint/performance/noImgElement: ImageResponse renders the supplied SVG into a PNG. */}
        <img src={wordmark} width={190} height={42} alt="b4.run" />
        <span style={{ fontSize: 20, color: COLOR["ink-muted"] }}>Agent Workspace</span>
      </div>
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          fontSize: 88,
          lineHeight: 1.04,
          letterSpacing: "-0.035em",
        }}
      >
        <span>One Mac app</span>
        <span>for all your agents.</span>
      </div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          borderTop: `1px solid ${COLOR.rule}`,
          paddingTop: 24,
          fontSize: 22,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 28 }}>
          {AGENTS.map((agent) => (
            <div key={agent} style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <div style={{ width: 14, height: 14, borderRadius: 7, background: COLOR.relay }} />
              {agent}
            </div>
          ))}
        </div>
        <span style={{ color: COLOR["ink-muted"] }}>Free to download</span>
      </div>
    </div>,
    { ...size, fonts: [{ name: "Hanken Grotesk", data: font, weight: 600, style: "normal" }] },
  )
}
