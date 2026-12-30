import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

let host: string | null = "b4.run"
vi.mock("next/headers", () => ({
  headers: async () => new Headers(host === null ? {} : { host }),
}))

import { CTA_IDS } from "../lib/analytics/events"
import Page, { metadata } from "./page"

async function html(forHost: string | null): Promise<string> {
  host = forHost
  return renderToStaticMarkup(await Page())
}

beforeEach(() => {
  host = "b4.run"
})

describe("/app", () => {
  it("links the latest notarized zip by its stable alias and shows the Homebrew line", async () => {
    const out = await html("b4.run")
    expect(out).toContain(
      'href="https://github.com/cacheplane/b4app/releases/latest/download/Agent-Workspace.zip"',
    )
    const brew = [
      "tap cacheplane/tap",
      "trust --cask cacheplane/tap/agent-workspace",
      "install --cask cacheplane/tap/agent-workspace",
    ]
    const at = brew.map((command) => out.indexOf(`brew ${command}`))
    expect(at.every((index) => index > 0)).toBe(true)
    expect(at).toEqual([...at].sort((a, b) => a - b))
  })

  it("states the requirements and names the iPhone app without a version or a made-up link", async () => {
    const out = await html("b4.run")
    for (const text of [
      "Apple silicon",
      "macOS 26 or later",
      "passkey",
      "Apple ID",
      "Codex",
      "Claude Code",
      "B4 project",
    ])
      expect(out).toContain(text)
    expect(out).toContain("It is on the App Store.")
    expect(out).not.toMatch(/coming soon|apps\.apple\.com|TestFlight|\b0\.\d+\.\d+/)
  })

  it.each(["b4.run", "test.b4.run"])(
    "gives every download a declared id of its own on %s",
    async (forHost) => {
      const ids = [...(await html(forHost)).matchAll(/data-cta-id="([^"]+)"/g)].map((m) => m[1])
      const beta = forHost === "test.b4.run"
      expect(ids).toContain(beta ? "download_beta_releases" : "download_mac_zip")
      expect(ids).not.toContain(beta ? "download_mac_zip" : "download_beta_releases")
      for (const id of ["app_quickstart_download", "app_download_closing"])
        expect(ids).toContain(id)
      for (const id of ids) expect(CTA_IDS as readonly (string | undefined)[]).toContain(id)
    },
  )

  it.each([
    ["b4.run", "https://github.com/cacheplane/b4app/releases/latest/download/Agent-Workspace.zip"],
    ["test.b4.run", "https://github.com/cacheplane/b4app/releases"],
  ])("makes every lime button on %s the download itself", async (forHost, href) => {
    const lime = (await html(forHost)).match(/<a [^>]*data-variant="accent"[^>]*>/g) ?? []
    expect(lime).toHaveLength(3)
    for (const button of lime) expect(button).toContain(`href="${href}"`)
  })

  it("links the pre-release page on test.b4.run", async () => {
    const out = await html("test.b4.run")
    expect(out).toContain('href="https://github.com/cacheplane/b4app/releases"')
    expect(out).not.toContain("latest/download")
    expect(out).not.toContain("brew install")
  })

  it("shows the app and marks its own signal surface", async () => {
    const out = await html("b4.run")
    expect(out).toContain('data-signal-surface="app"')
    expect(out).toContain("/media/app/app-hero-wide.png")
    expect(out).toMatch(
      /<section[^>]*aria-label="Homebrew commands"[^>]*>[\s\S]*<pre tabindex="0"/i,
    )
  })

  it("can be indexed, under its own title", () => {
    expect(metadata.robots).toBeUndefined()
    const title = "Agent Workspace: one Mac app for all your agents"
    expect(metadata.openGraph).toMatchObject({ title })
    expect(metadata.twitter).toMatchObject({ title })
    expect(JSON.stringify(metadata)).not.toContain("LangGraph")
  })
})
