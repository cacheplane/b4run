import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

let host: string | null = "b4.run"
vi.mock("next/headers", () => ({
  headers: async () => new Headers(host === null ? {} : { host }),
}))

import { CTA_IDS } from "../../lib/analytics/events"
import Page, { metadata } from "./page"

async function html(forHost: string | null): Promise<string> {
  host = forHost
  return renderToStaticMarkup(await Page())
}

beforeEach(() => {
  host = "b4.run"
})

describe("/app/download", () => {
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

  it("states the requirements and promises no version or iPhone release", async () => {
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
    expect(out).toContain("The iPhone app is coming soon.")
    expect(out).not.toMatch(/App Store|TestFlight|\b0\.\d+\.\d+/)
  })

  it.each(["b4.run", "test.b4.run"])("uses one declared download action on %s", async (forHost) => {
    const ids = [...(await html(forHost)).matchAll(/data-cta-id="([^"]+)"/g)].map((m) => m[1])
    expect(ids).toHaveLength(1)
    expect(CTA_IDS as readonly (string | undefined)[]).toContain(ids[0])
  })

  it("links the pre-release page on test.b4.run", async () => {
    const out = await html("test.b4.run")
    expect(out).toContain('href="https://github.com/cacheplane/b4app/releases"')
    expect(out).not.toContain("latest/download")
  })

  it("shows the app and marks its own signal surface", async () => {
    const out = await html("b4.run")
    expect(out).toContain('data-signal-surface="download"')
    expect(out).toContain('aria-label="Agent Workspace on a Mac.')
    expect(out).toMatch(/<pre[^>]*tabindex="0"[^>]*role="region"/i)
  })

  it("is noindex, with its own sharing card", () => {
    expect(metadata.robots).toMatchObject({ index: false })
    expect(metadata.openGraph).toMatchObject({
      title: "Download Agent Workspace",
    })
    expect(metadata.twitter).toMatchObject({
      title: "Download Agent Workspace",
    })
    expect(JSON.stringify(metadata)).not.toContain("LangGraph")
  })
})
