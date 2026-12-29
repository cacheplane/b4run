// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, expect, it, vi } from "vitest"
import { track } from "../lib/analytics/client"
import { CTA_IDS, SIGNAL_SURFACES } from "../lib/analytics/events"
import { CopyPromptButton } from "./CopyPromptButton"
import { HeaderInner } from "./HeaderInner"
import { DeveloperHome } from "./homepage/DeveloperHome"
import { MobileMenu } from "./MobileMenu"

vi.mock("../lib/analytics/client", () => ({ track: vi.fn() }))

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }),
}))

afterEach(() => vi.doUnmock("../lib/growth/updates-enabled"))

it.each([true, false])(
  "only uses declared call-to-action ids and surfaces in rendered markup (updates enabled=%s)",
  async (enabled) => {
    vi.resetModules()
    vi.doMock("../lib/growth/updates-enabled", () => ({ UPDATES_FORM_ENABLED: enabled }))
    const { Footer } = await import("./Footer")
    const { BlogCta } = await import("./blog/BlogCta")
    const html = [
      renderToStaticMarkup(<Footer />),
      renderToStaticMarkup(<BlogCta />),
      renderToStaticMarkup(<HeaderInner repoUrl="https://github.com/cacheplane/b4run" />),
      renderToStaticMarkup(<MobileMenu />),
      renderToStaticMarkup(<CopyPromptButton prompt="p" variant="docs" />),
    ].join("")
    document.body.innerHTML = html
    const ids = [...document.querySelectorAll("[data-cta-id]")].map((e) =>
      e.getAttribute("data-cta-id"),
    )
    const surfaces = [...document.querySelectorAll("[data-signal-surface]")].map((e) =>
      e.getAttribute("data-signal-surface"),
    )
    expect(ids.length).toBeGreaterThan(10)
    expect(ids.includes("footer_updates")).toBe(enabled)
    expect(ids.includes("blog_cta_updates")).toBe(enabled)
    expect(surfaces).toEqual(expect.arrayContaining(["header", "mobile_nav", "footer", "blog"]))
    for (const id of ids) expect(CTA_IDS as readonly (string | null)[]).toContain(id)
    for (const s of surfaces) expect(SIGNAL_SURFACES as readonly (string | null)[]).toContain(s)
  },
)

it("gives /framework its own surface and call-to-action ids", async () => {
  document.body.innerHTML = renderToStaticMarkup(await DeveloperHome())
  expect(document.querySelector("main")?.getAttribute("data-signal-surface")).toBe("framework")
  const ids = [...document.querySelectorAll("[data-cta-id]")].map((e) =>
    e.getAttribute("data-cta-id"),
  )
  expect(ids).toEqual([
    "framework_get_started",
    "framework_live_demo",
    "framework_get_started_closing",
  ])
  for (const id of ids) expect(CTA_IDS as readonly (string | null)[]).toContain(id)
})

// The header renders the mobile menu, which holds its one install chip.
it.each([
  ["mobile_nav", <HeaderInner key="h" repoUrl="https://github.com/cacheplane/b4run" />],
  ["mobile_nav", <MobileMenu key="m" />],
] as const)(
  "the %s install chip reports its surface and never the command",
  async (surface, element) => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async () => {} },
    })
    vi.mocked(track).mockClear()
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }))
    const container = document.createElement("div")
    document.body.append(container)
    const root = createRoot(container)
    await act(async () => root.render(element))
    const chip = container.querySelector<HTMLButtonElement>('[data-ui="copy-command"] button')
    await act(async () => chip?.click())
    expect(track).toHaveBeenCalledWith("site:install_command_copied", { surface })
    expect(JSON.stringify(vi.mocked(track).mock.calls)).not.toContain("npm create")
    await act(async () => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  },
)
