import { readFile } from "node:fs/promises"
import { describe, expect, it } from "vitest"

const source = await readFile(new URL("./MobileMenu.tsx", import.meta.url), "utf8")

describe("MobileMenu modal behavior", () => {
  it("uses the native modal dialog lifecycle instead of a focusable hidden overlay", () => {
    expect(source).toContain("<dialog")
    expect(source).toContain(".showModal()")
    expect(source).toContain("onCancel=")
    expect(source).toContain("triggerRef.current?.focus()")
    expect(source).toContain('matchMedia("(min-width: 48rem)")')
    expect(source).toContain('addEventListener("change"')
    expect(source).not.toContain("opacity-0 pointer-events-none")
  })
})

describe("MobileMenu content", () => {
  it("puts the documentation before the site links, for a reader already in the docs", () => {
    const docs = source.indexOf("<MobileDocsNav")
    expect(docs).toBeGreaterThan(0)
    expect(docs).toBeLessThan(source.indexOf("siteNavFor(pathname).map"))
  })

  it("shares the header's links and adds Download and the scaffold command", () => {
    expect(source).toContain("siteNavFor(pathname)")
    expect(source).toContain('data-cta-id="header_download"')
    expect(source).toContain('command="npm create b4-app@latest my-agent"')
  })

  it("gives every row at least the 44px touch target", async () => {
    const css = await readFile(new URL("./homepage/header.module.css", import.meta.url), "utf8")
    // --space-14 is 56px.
    expect(css).toMatch(/\.menuLink\s*\{[^}]*min-height:\s*var\(--space-14\)/)
  })
})
