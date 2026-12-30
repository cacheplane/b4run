// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { expect, it, vi } from "vitest"
import { HomebrewInstall } from "../../components/home/HomebrewInstall"
import { track } from "../../lib/analytics/client"
import { SIGNAL_SURFACES } from "../../lib/analytics/events"
import { Homebrew } from "./Homebrew"

vi.mock("../../lib/analytics/client", () => ({ track: vi.fn() }))

it("copies all three commands and reports the surface, never the commands", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const writeText = vi.fn(async (_text: string) => {})
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  })
  const container = document.createElement("div")
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => root.render(<Homebrew />))
  await act(async () => container.querySelector("button")?.click())
  expect(writeText.mock.calls[0]?.[0]).toBe(container.querySelector("pre")?.textContent)
  expect(track).toHaveBeenCalledWith("site:install_command_copied", {
    surface: "download",
  })
  expect(SIGNAL_SURFACES as readonly string[]).toContain("download")
  expect(JSON.stringify(vi.mocked(track).mock.calls)).not.toContain("brew")
  expect(container.querySelector("[role='status']")?.textContent).toBe("Copied")
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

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
