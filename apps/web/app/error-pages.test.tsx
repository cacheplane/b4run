// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import RouteError from "./error"
import GlobalError from "./global-error"

vi.mock("next/font/google", () => ({
  Hanken_Grotesk: () => ({ variable: "font-hanken" }),
  JetBrains_Mono: () => ({ variable: "font-mono" }),
}))

const container = document.createElement("div")
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {})
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.restoreAllMocks()
})

describe("route error page", () => {
  it("says what happened, logs it, and retries on request", async () => {
    const retry = vi.fn()
    const error = Object.assign(new Error("secret detail"), { digest: "3281" })
    await act(async () => root.render(<RouteError error={error} retry={retry} />))

    const heading = container.querySelector("main#content h1")
    expect(heading?.textContent).toBe("Something went wrong.")
    expect(document.activeElement).toBe(heading)
    expect(container.textContent).toContain("Error ID: 3281")
    expect(container.textContent).not.toContain("secret detail")
    expect(console.error).toHaveBeenCalledWith(error)
    expect(container.querySelector('a[href="/"]')?.textContent).toBe("Go to the home page")

    await act(async () => container.querySelector("button")?.click())
    expect(retry).toHaveBeenCalledTimes(1)
  })

  it.each([undefined, null, "text", new Error("no digest"), { digest: 7 }])(
    "shows no ID for %s",
    (error) => {
      const html = renderToStaticMarkup(<RouteError error={error} retry={() => {}} />)
      expect(html).not.toContain("Error ID")
    },
  )
})

describe("global error page", () => {
  it("is a whole document with the site's fonts, a title and the logo", () => {
    const html = renderToStaticMarkup(<GlobalError error={new Error("x")} retry={() => {}} />)
    expect(html).toMatch(/^<html lang="en" class="font-hanken font-mono">/)
    expect(html).toContain("<title>Something went wrong | B4.run</title>")
    expect(html).toContain('aria-label="B4.run home"')
    expect(html).toContain("Something went wrong.</h1>")
  })
})
