// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { expect, it, vi } from "vitest"
import { HubCommands } from "./HubCommands"
import { HUB_SETUPS } from "./hub-setup"

it("shows one way at a time, and copies the commands of the one it shows", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } })
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const copyButton = () => host.querySelector<HTMLElement>("[data-cta-id]")
  try {
    await act(async () => root.render(<HubCommands />))
    const tabs = [...host.querySelectorAll<HTMLElement>("[role='tab']")]
    expect(tabs.map((tab) => tab.textContent)).toEqual(HUB_SETUPS.map(({ label }) => label))
    for (const [index, { commands, copyId }] of HUB_SETUPS.entries()) {
      if (index > 0)
        await act(async () =>
          tabs[index - 1]?.dispatchEvent(
            new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
          ),
        )
      expect(tabs[index]?.getAttribute("aria-selected")).toBe("true")
      const shown = host.querySelectorAll("[role='tabpanel'][data-active='true']")
      expect(shown).toHaveLength(1)
      expect(shown[0]?.id).toBe(tabs[index]?.getAttribute("aria-controls"))
      expect(copyButton()?.getAttribute("data-cta-id")).toBe(copyId)
      await act(async () => copyButton()?.click())
      expect(writeText).toHaveBeenLastCalledWith(commands.join("\n"))
    }
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})
