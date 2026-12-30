import { readFile } from "node:fs/promises"
import { describe, expect, it } from "vitest"

const source = await readFile(new URL("./MobileMenu.tsx", import.meta.url), "utf8")

describe("MobileMenu modal behavior", () => {
  it("uses the native modal dialog lifecycle instead of a focusable hidden overlay", () => {
    expect(source).toContain("<dialog")
    expect(source).toContain(".showModal()")
    expect(source).toContain("onCancel=")
    expect(source).toContain("triggerRef.current?.focus()")
    expect(source).toContain('matchMedia("(min-width: 64rem)")')
    expect(source).toContain('addEventListener("change"')
    expect(source).not.toContain("opacity-0 pointer-events-none")
  })
})

describe("MobileMenu content", () => {
  it("keeps guide navigation in the Docs tab for documentation readers", () => {
    expect(source).toContain('role="tablist"')
    expect(source).toContain("<MobileDocsNav")
    expect(source).toContain("<MobileDocsSearch")
  })

  it("shares the header's links and adds Download and the scaffold command", () => {
    expect(source).toContain("NAV_PANELS")
    expect(source).toContain('data-cta-id="header_download"')
    expect(source).toContain('command="npm create b4-app@latest my-agent"')
  })
})
