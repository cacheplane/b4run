// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import DocsError from "../../docs/error"
import DocsLayout from "../../docs/layout"
import { DocsMenu } from "./DocsMenu"
import { DOCS_PAGES } from "./nav"

const location = vi.hoisted(() => ({ pathname: "/docs/tools" }))
vi.mock("next/navigation", () => ({ usePathname: () => location.pathname }))

const container = document.createElement("div")
let root: ReturnType<typeof createRoot>
beforeEach(() => {
  location.pathname = "/docs/tools"
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.restoreAllMocks()
})

const menu = () => container.querySelector<HTMLDetailsElement>("[data-docs-menu]")
async function setOpen(open: boolean) {
  await act(async () => {
    const details = menu()
    if (!details) throw new Error("no docs menu")
    details.open = open
    details.dispatchEvent(new Event("toggle"))
  })
}

describe("docs menu below the sidebar's width", () => {
  it("lists every page once opened, with the current one marked", async () => {
    await act(async () => root.render(<DocsMenu />))
    expect(menu()?.className).toContain("lg:hidden")
    expect(container.querySelectorAll("a")).toHaveLength(0)
    await setOpen(true)
    for (const page of DOCS_PAGES)
      expect(container.querySelector(`a[href="${page.href}"]`)).not.toBeNull()
    expect(container.querySelector('a[aria-current="page"]')?.getAttribute("href")).toBe(
      "/docs/tools",
    )
  })

  it("closes on Escape with focus on its button, and when the page changes", async () => {
    await act(async () => root.render(<DocsMenu />))
    await setOpen(true)
    await act(async () => {
      container
        .querySelector("a")
        ?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    })
    expect(menu()?.open).toBe(false)
    expect(document.activeElement).toBe(container.querySelector("summary"))

    await setOpen(true)
    location.pathname = "/docs/state"
    await act(async () => root.render(<DocsMenu />))
    expect(menu()?.open).toBe(false)
  })
})

describe("docs layout", () => {
  it("keeps a search button on tablets, where neither the header nor the sidebar shows one", () => {
    const html = renderToStaticMarkup(<DocsLayout>page</DocsLayout>)
    const bar = html.slice(html.lastIndexOf("data-docs-menu"))
    expect(bar).toMatch(/^[\s\S]*?<div class="max-md:hidden"><button[^>]*data-docs-search-trigger/)
  })
})

describe("docs error page", () => {
  it("offers another try and keeps the error's own text to the console", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const retry = vi.fn()
    const error = Object.assign(new Error("secret detail"), { digest: "3281" })
    await act(async () => root.render(<DocsError error={error} retry={retry} />))
    expect(container.querySelector("h1")?.textContent).toBe("This page did not load.")
    expect(document.activeElement).toBe(container.querySelector("h1"))
    expect(container.textContent).toContain("Error ID: 3281")
    expect(container.textContent).not.toContain("secret detail")
    expect(console.error).toHaveBeenCalledWith(error)
    await act(async () => container.querySelector("button")?.click())
    expect(retry).toHaveBeenCalledTimes(1)
  })
})
