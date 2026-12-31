// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { ApiFilters } from "./ApiFilters"
import { ApiNavigation } from "./ApiNavigation"

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: React.ComponentProps<"a"> & { prefetch?: boolean }) => {
    const { prefetch: _, ...rest } = props
    return (
      <a href={href} {...rest}>
        {children}
      </a>
    )
  },
}))

const container = document.createElement("div")
let root: ReturnType<typeof createRoot>
beforeEach(() => {
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const groups = ["sdk", "testing"].map((pkg) => ({
  href: `/docs/api/${pkg}`,
  importPath: `@b4run/${pkg}`,
  packageName: `@b4run/${pkg}`,
  audience: pkg === "sdk" ? "application" : "testing",
  runtime: "edge-safe",
  purity: "not-claimed",
  stability: "supported",
  symbols: [{ name: "Example", href: `/docs/api/${pkg}/Example`, kind: "interface", summary: "" }],
}))

it("loads only the open package, marks the current symbol and links to guides", async () => {
  const fetcher = vi.fn(async () => Response.json(groups.slice(0, 1)))
  vi.stubGlobal("fetch", fetcher)
  await act(async () => root.render(<ApiNavigation pathname="/docs/api/sdk/Example" />))
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(fetcher.mock.calls[0]).toContain("/api/reference/sdk")
  expect(
    container.querySelector("details[open] details[open] [aria-current=page]")?.textContent,
  ).toContain("Example")
  expect(container.querySelector('a[href="/docs/getting-started"]')?.textContent).toContain(
    "Guides",
  )
})

it("distinguishes duplicate names by import path and returns focus on reset", async () => {
  await act(async () => root.render(<ApiFilters groups={groups} />))
  const search = container.querySelector("input")
  if (!search) throw new Error("Missing search field")
  const type = async (value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(search, value)
      search.dispatchEvent(new Event("input", { bubbles: true }))
    })
  const status = () => container.querySelector('[role="status"]')?.textContent
  expect(status()).toBe("2 symbols")
  await type("SDK EXAMPLE")
  expect(status()).toBe("1 symbol")
  expect(container.querySelector("section")?.getAttribute("aria-label")).toBe("@b4run/sdk")
  await type("missing")
  expect(status()).toBe("0 symbols")
  await act(async () =>
    Array.from(container.querySelectorAll("button"))
      .find((b) => b.textContent === "Reset")
      ?.click(),
  )
  expect(status()).toBe("2 symbols")
  expect(document.activeElement).toBe(search)
})
