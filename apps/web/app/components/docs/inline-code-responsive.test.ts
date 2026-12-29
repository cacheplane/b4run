import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { type ComponentType, createElement, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
// Aliased: MDX requires the hook name, but this is a plain factory.
import { useMDXComponents as buildMdxComponents } from "../../../mdx-components"

const CSS = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "../../styles/prose.css"),
  "utf8",
)

describe("responsive inline code", () => {
  it("never forces long inline code onto one line, and keeps its shape when it wraps", () => {
    // prose.css lives in @layer components, so every rule is indented one level.
    const baseRule = /^ *\.mdx-inline-code\s*{([^}]*)}/m.exec(CSS)?.[1]

    expect(baseRule).toBeDefined()
    expect(baseRule).not.toMatch(/white-space:\s*nowrap/)
    expect(baseRule).toMatch(/[^-]box-decoration-break:\s*clone/)
  })

  it("keeps a short chip in one piece", () => {
    expect(CSS).toMatch(/\.mdx-inline-code:where\(\[data-short\]\)\s*{\s*white-space:\s*nowrap;/)
    const Code = buildMdxComponents({}).code as ComponentType<{ children: ReactNode }>
    // Highlighted inline code arrives as nested spans, not as a string.
    const chip = (code: string) =>
      renderToStaticMarkup(
        createElement(Code, null, createElement("span", null, createElement("span", null, code))),
      )
    expect(chip("b4 build")).toContain("data-short")
    expect(chip("createPostgresPermissionsStore()")).not.toContain("data-short")
  })

  it("never outranks the block-code reset, which keeps a fence's indentation", () => {
    expect(CSS).not.toMatch(/\.mdx-inline-code(?:\[data-short\]|:not\()/)
  })

  it("wraps inline code below 48rem while preserving block-code behavior", () => {
    // prose.css has several 47.999rem media blocks; take the one about inline code.
    // A block closes at the layer indent (two spaces); nested rules close deeper.
    const mediaRule = [
      ...CSS.matchAll(/@media\s*\(max-width:\s*47\.999rem\)\s*{([\s\S]*?)\n {2}}/g),
    ]
      .map((m) => m[1])
      .find((body) => body?.trimStart().startsWith(".mdx-inline-code"))

    expect(mediaRule).toMatch(
      /\.mdx-inline-code:where\(:not\(\[data-short\]\)\)\s*{[^}]*white-space:\s*normal;[^}]*overflow-wrap:\s*anywhere;/s,
    )
    expect(mediaRule).toMatch(
      /pre \.mdx-inline-code\s*{[^}]*white-space:\s*inherit;[^}]*overflow-wrap:\s*normal;/s,
    )
  })
})
