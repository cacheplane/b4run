// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import DocsError from "../../docs/error"
import DocsLayout from "../../docs/layout"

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

describe("docs layout", () => {
  it("leaves mobile navigation to the global menu and retains the no-script fallback", () => {
    const html = renderToStaticMarkup(<DocsLayout>page</DocsLayout>)
    expect(html).toContain("Documentation audience")
    expect(html).not.toContain("data-docs-menu")
    expect(html).toContain("data-docs-noscript-nav")
    expect(html.match(/data-docs-search-trigger/g)).toHaveLength(1)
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
