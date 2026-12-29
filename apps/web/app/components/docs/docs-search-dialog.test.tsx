// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { track } from "../../lib/analytics/client"
import { DocsSearch, DocsSearchTrigger } from "./DocsSearch"
import { openDocsSearch, resetDocsSearchIndex } from "./docs-search-events"
import type { DocsSearchEntry } from "./search-index"

vi.mock("../../lib/analytics/client", () => ({ track: vi.fn() }))

let pathname = "/docs/retry"
const push = vi.fn()
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  usePathname: () => pathname,
}))

const INDEX: readonly DocsSearchEntry[] = [
  {
    area: "app",
    href: "/docs/app/troubleshooting",
    title: "Retry an app connection",
    section: "Accounts and help",
    headings: [],
    sections: [],
    aliases: [],
    canonicalAliases: [],
    aliasSurfaces: {},
  },
  {
    area: "framework",
    href: "/docs/retry",
    title: "Retry",
    section: "Agent capabilities",
    headings: [{ text: "Backoff", level: 2, anchor: "backoff" }],
    sections: [
      { anchor: null, text: "Retries transient model failures.", terms: [] },
      { anchor: "backoff", text: "Backoff is exponential with jitter.", terms: [] },
    ],
    aliases: [],
    canonicalAliases: [],
    aliasSurfaces: {},
  },
  {
    area: "framework",
    href: "/docs/api/sdk",
    title: "@b4run/sdk",
    section: "API Reference",
    headings: [],
    sections: [],
    aliases: ["agent"],
    canonicalAliases: ["agent"],
    aliasSurfaces: { agent: "@b4run/sdk" },
  },
]

// jsdom has no modal dialog support; model the parts the component uses.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "")
  }
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open")
    this.dispatchEvent(new Event("close"))
  }
})

const fetchMock = vi.fn()
beforeEach(() => {
  pathname = "/docs/retry"
  resetDocsSearchIndex()
  push.mockReset()
  vi.mocked(track).mockClear()
  fetchMock.mockReset()
  fetchMock.mockResolvedValue(new Response(JSON.stringify(INDEX)))
  vi.stubGlobal("fetch", fetchMock)
})

const roots: ReturnType<typeof createRoot>[] = []
afterEach(async () => {
  for (const root of roots) await act(async () => root.unmount())
  roots.length = 0
  document.body.innerHTML = ""
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function render() {
  const container = document.createElement("div")
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  await act(async () =>
    root.render(
      <>
        <DocsSearchTrigger />
        <DocsSearch />
      </>,
    ),
  )
  return container
}

const dialog = () => document.querySelector<HTMLDialogElement>("dialog[data-docs-search-dialog]")
const input = () => dialog()?.querySelector<HTMLInputElement>('[role="combobox"]') ?? null
const options = () => [...(dialog()?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])]
const status = () => dialog()?.querySelector('[role="status"]')?.textContent ?? ""
const flushTimers = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)))

async function openFromTrigger(container: HTMLElement) {
  const trigger = container.querySelector<HTMLButtonElement>("[data-docs-search-trigger]")
  if (!trigger) throw new Error("no trigger")
  trigger.focus()
  await act(async () => trigger.click())
  await flushTimers()
  return trigger
}

async function type(value: string) {
  const field = input()
  if (!field) throw new Error("no input")
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set
    setter?.call(field, value)
    field.dispatchEvent(new Event("input", { bubbles: true }))
  })
}

async function key(target: EventTarget, init: KeyboardEventInit) {
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }))
  })
}

describe("docs search dialog", () => {
  it.each(["/docs/app/install", "/docs/retry", "/docs"])(
    "defaults search scope from %s and lets readers search both audiences",
    async (path) => {
      pathname = path
      const container = await render()
      await openFromTrigger(container)
      const select = dialog()?.querySelector<HTMLSelectElement>(
        'select[aria-label="Search audience"]',
      )
      expect(select?.value).toBe(
        path === "/docs" ? "all" : path.startsWith("/docs/app/") ? "app" : "framework",
      )
      await type("retry")
      const before = options()
        .map((option) => option.textContent)
        .join(" ")
      if (path !== "/docs")
        expect(before.includes("Retry an app connection")).toBe(path.startsWith("/docs/app/"))
      await act(async () => {
        if (!select) throw new Error("missing audience control")
        select.value = "all"
        select.dispatchEvent(new Event("change", { bubbles: true }))
      })
      expect(
        options()
          .map((option) => option.textContent)
          .join(" "),
      ).toContain("Retry an app connection")
      expect(
        options()
          .map((option) => option.textContent)
          .join(" "),
      ).toContain("Framework")
    },
  )

  it("offers the other audience's matches when a scoped search finds nothing", async () => {
    const container = await render()
    await openFromTrigger(container)
    const elsewhere = () =>
      dialog()?.querySelector<HTMLButtonElement>("[data-search-elsewhere]") ?? null
    await type("backoff")
    expect(elsewhere()).toBeNull()

    await type("connection")
    expect(options()).toHaveLength(0)
    expect(status()).toBe("No results for “connection” in Framework. Show 1 result in App.")
    expect(elsewhere()?.textContent).toBe("Show 1 result in App")
    await act(async () => elsewhere()?.click())
    expect(dialog()?.querySelector("select")?.value).toBe("app")
    expect(options().map((option) => option.textContent)).toEqual([
      expect.stringContaining("Retry an app connection"),
    ])
    expect(elsewhere()).toBeNull()
    expect(document.activeElement).toBe(input())
  })

  it("prefers the other audience's full match over a partial one here", async () => {
    const container = await render()
    await openFromTrigger(container)
    await type("retry connection")
    expect(options().length).toBeGreaterThan(0)
    expect(dialog()?.querySelector("[data-search-elsewhere]")?.textContent).toBe(
      "Show 1 result in App",
    )
  })

  it("keeps to the part of the screen a phone keyboard leaves visible", async () => {
    const viewport = Object.assign(new EventTarget(), {
      scale: 1,
      offsetTop: 0,
      height: 800,
    })
    vi.stubGlobal("visualViewport", viewport)
    vi.spyOn(HTMLDialogElement.prototype, "clientHeight", "get").mockReturnValue(800)
    const container = await render()
    await openFromTrigger(container)
    const covered = () => dialog()?.style.getPropertyValue("--visible-bottom")
    expect(covered()).toBe("0px")
    Object.assign(viewport, { height: 460, offsetTop: 20 })
    viewport.dispatchEvent(new Event("resize"))
    expect(covered()).toBe("320px")
    expect(dialog()?.style.getPropertyValue("--visible-top")).toBe("20px")
    Object.assign(viewport, { scale: 2, height: 230 })
    viewport.dispatchEvent(new Event("resize"))
    expect(covered()).toBe("320px")
  })

  it("opens as a native modal dialog and fetches the index only on first open", async () => {
    const container = await render()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(dialog()?.open).toBe(false)
    await openFromTrigger(container)
    expect(dialog()?.open).toBe(true)
    expect(fetchMock).toHaveBeenCalledWith("/search-index.json")
    expect(document.activeElement).toBe(input())
  })

  it("is an ARIA combobox that points at the active option and announces the count", async () => {
    const container = await render()
    await openFromTrigger(container)
    const field = input() as HTMLInputElement
    expect(field.getAttribute("aria-label")).toBe("Search docs")
    const listbox = dialog()?.querySelector('[role="listbox"]')
    expect(field.getAttribute("aria-controls")).toBe(listbox?.id)

    await type("backoff")
    expect(status()).toBe("1 result")
    const [first] = options()
    expect(field.getAttribute("aria-activedescendant")).toBe(first?.id)
    expect(first?.getAttribute("aria-selected")).toBe("true")

    await type("zzzz-nothing")
    expect(status()).toBe("No results for “zzzz-nothing”")
    expect(field.hasAttribute("aria-activedescendant")).toBe(false)
    expect(field.getAttribute("aria-expanded")).toBe("false")
  })

  it("moves the active option with the arrow keys, wrapping, and navigates on Enter", async () => {
    const container = await render()
    await openFromTrigger(container)
    await type("r")
    const field = input() as HTMLInputElement
    const count = options().length
    expect(count).toBeGreaterThan(1)
    await key(field, { key: "ArrowDown" })
    expect(field.getAttribute("aria-activedescendant")).toBe(options()[1]?.id)
    await key(field, { key: "ArrowUp" })
    await key(field, { key: "ArrowUp" })
    expect(field.getAttribute("aria-activedescendant")).toBe(options()[count - 1]?.id)
    await key(field, { key: "Enter" })
    expect(push).toHaveBeenCalledTimes(1)
    expect(dialog()?.open).toBe(false)
  })

  it("choosing a search result reports docs:search_result_click without the query", async () => {
    const container = await render()
    await openFromTrigger(container)
    vi.mocked(track).mockClear()
    await type("backoff")
    await key(input() as HTMLInputElement, { key: "Enter" })
    expect(track).toHaveBeenCalledTimes(1)
    expect(track).toHaveBeenCalledWith("docs:search_result_click")
    expect(JSON.stringify(vi.mocked(track).mock.calls)).not.toContain("backoff")
  })

  it("names the export an API page matched through", async () => {
    const container = await render()
    await openFromTrigger(container)
    await type("agent")
    const match = options()[0]?.querySelector('[data-search-match="alias"]')
    expect(match?.textContent).toBe("agent in @b4run/sdk")
  })

  it("shows a body-text snippet without raw Markdown heading markers", async () => {
    const container = await render()
    await openFromTrigger(container)
    await type("jitter")
    const [hit] = options()
    expect(hit?.textContent).toContain("Backoff")
    expect(hit?.textContent).not.toContain("#")
    expect(hit?.querySelector("mark")?.textContent).toBe("jitter")
  })

  it("closes on Escape and returns focus to the trigger", async () => {
    const container = await render()
    const trigger = await openFromTrigger(container)
    await key(input() as HTMLInputElement, { key: "Escape" })
    expect(dialog()?.open).toBe(false)
    await flushTimers()
    expect(document.activeElement).toBe(trigger)
  })

  it("opens with Cmd/Ctrl-K and with / outside text fields, but not / while typing", async () => {
    await render()
    await key(window, { key: "k", metaKey: true })
    expect(dialog()?.open).toBe(true)
    await key(input() as HTMLInputElement, { key: "Escape" })
    await key(window, { key: "k", ctrlKey: true })
    expect(dialog()?.open).toBe(true)
    await key(input() as HTMLInputElement, { key: "Escape" })

    await key(document.body, { key: "/" })
    expect(dialog()?.open).toBe(true)
    await key(input() as HTMLInputElement, { key: "Escape" })

    const textarea = document.createElement("textarea")
    document.body.append(textarea)
    await key(textarea, { key: "/" })
    expect(dialog()?.open).toBe(false)
  })

  it("reports docs:search_open exactly once for a Cmd/Ctrl-K keydown", async () => {
    await render()
    await key(window, { key: "k", metaKey: true })
    expect(dialog()?.open).toBe(true)
    expect(track).toHaveBeenCalledTimes(1)
    expect(track).toHaveBeenCalledWith("docs:search_open")
  })

  it("opens from another trigger via the open event and returns focus to it", async () => {
    await render()
    const external = document.createElement("button")
    document.body.append(external)
    external.focus()
    await act(async () => openDocsSearch())
    expect(dialog()?.open).toBe(true)
    await act(async () =>
      dialog()?.querySelector<HTMLButtonElement>('[aria-label="Close search"]')?.click(),
    )
    expect(dialog()?.open).toBe(false)
    await flushTimers()
    expect(document.activeElement).toBe(external)
  })

  it("reports a failed index fetch and retries it", async () => {
    fetchMock.mockResolvedValueOnce(new Response("nope", { status: 500 }))
    const container = await render()
    await openFromTrigger(container)
    expect(status()).toMatch(/unavailable/)
    await act(async () =>
      [...(dialog()?.querySelectorAll("button") ?? [])]
        .find((button) => button.textContent === "Try again")
        ?.click(),
    )
    await flushTimers()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await type("retry")
    expect(options().length).toBeGreaterThan(0)
  })
})
