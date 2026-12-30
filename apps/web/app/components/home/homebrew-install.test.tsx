// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { expect, it, vi } from "vitest"
import { track } from "../../lib/analytics/client"
import { HomebrewInstall } from "./HomebrewInstall"

vi.mock("../../lib/analytics/client", () => ({ track: vi.fn() }))

it("reveals and copies the same commands from the home page and collapses again", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } })
  const host = document.createElement("div")
  const root = createRoot(host)
  try {
    await act(async () => root.render(<HomebrewInstall />))
    const toggle = host.querySelector("button")
    const panel = host.querySelector("[hidden]")
    if (!toggle || !panel) throw new Error("Missing Homebrew disclosure")
    expect(toggle.getAttribute("aria-controls")).toBe(panel.id)
    await act(async () => toggle.click())
    expect(panel.hasAttribute("hidden")).toBe(false)
    expect(toggle.getAttribute("aria-expanded")).toBe("true")
    await act(async () => panel.querySelector("button")?.click())
    expect(writeText).toHaveBeenCalledWith(panel.querySelector("pre")?.textContent)
    expect(track).toHaveBeenCalledWith("site:install_command_copied", { surface: "home" })
    await act(async () => toggle.click())
    expect(panel.hasAttribute("hidden")).toBe(true)
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})
