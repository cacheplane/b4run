import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { Button } from "./Button"
import { Card } from "./Card"
import { CopyCommand } from "./CopyCommand"
import { ICON_NAMES, Icon } from "./Icon"
import { SiteLink } from "./SiteLink"

const ui = readFileSync(resolve(__dirname, "../../styles/ui.css"), "utf8")
/** The declarations of the first rule whose selector is exactly `selector`. */
const rule = (selector: string) => {
  const at = ui.indexOf(`\n  ${selector} {`)
  expect(at, selector).toBeGreaterThanOrEqual(0)
  return ui.slice(ui.indexOf("{", at) + 1, ui.indexOf("}", at))
}

describe("primitive styles", () => {
  it("buttons are 44px pills: ink by default, lime under ink text for the accent", () => {
    const button = rule('[data-ui="button"]')
    expect(button).toContain("min-height: var(--control-lg)")
    expect(button).toContain("border-radius: var(--radius-pill)")
    expect(button).toContain("background: var(--color-ink)")
    const accent = rule('[data-ui="button"][data-variant="accent"]')
    expect(accent).toContain("background: var(--color-relay)")
    expect(accent).toContain("color: var(--color-ink)")
  })

  it("compact button sizes apply only from 1024px, so touch targets stay 44px", () => {
    const buttons = ui.indexOf('[data-ui="button"][data-size="icon"]')
    const small = ui.indexOf("min-height: var(--control-sm)", buttons)
    expect(ui.lastIndexOf("@media (min-width: 64rem)", small)).toBeGreaterThan(buttons)
  })

  it("cards and callouts are borderless tints", () => {
    for (const selector of ['[data-ui="card"]', "[data-callout-type]"]) {
      expect(rule(selector)).toContain("background: var(--color-surface)")
      expect(rule(selector)).toContain("border-radius: var(--radius-card)")
      expect(rule(selector)).not.toMatch(/border(-left)?:/)
    }
  })

  it("selected tabs and segments are outlined, not only filled", () => {
    expect(rule('[data-prose-tabs] [aria-selected="true"]')).toContain(
      "border-color: var(--color-ink)",
    )
    expect(rule('[data-ui="segmented"] > a[aria-current]')).toContain(
      "border-color: var(--color-ink)",
    )
    expect(rule('[data-code-tab][role="tab"][aria-selected="true"]')).toContain(
      "border-color: var(--color-panel-accent)",
    )
  })

  it("the container shares one width and one gutter", () => {
    const container = rule('[data-ui="container"]')
    expect(container).toContain("max-width: var(--container-page)")
    expect(container).toContain("padding-inline: var(--site-gutter)")
  })
})

describe("primitives", () => {
  it("the play glyph is a filled triangle, not a character", () => {
    expect(renderToStaticMarkup(<Icon name="play" />)).toMatch(/<path fill="currentColor"/)
  })

  it("Button is a <button> without href and an <a> with one", () => {
    const button = renderToStaticMarkup(<Button>Go</Button>)
    expect(button).toMatch(/^<button [^>]*type="button"/)
    expect(button).toContain('data-ui="button" data-variant="primary"')
    const link = renderToStaticMarkup(
      <Button href="/docs" variant="secondary" size="sm">
        Go
      </Button>,
    )
    expect(link).toMatch(/^<a /)
    expect(link).toContain('data-ui="button" data-variant="secondary" data-size="sm"')
    expect(link).toContain('href="/docs"')
  })

  it("Button renders the lime accent variant and the 36px size", () => {
    expect(
      renderToStaticMarkup(
        <Button href="/app/download" variant="accent" size="md">
          Download
        </Button>,
      ),
    ).toBe(
      '<a data-ui="button" data-variant="accent" data-size="md" href="/app/download">Download</a>',
    )
  })

  it("Button forwards button attributes and lets type override the default", () => {
    const html = renderToStaticMarkup(
      <Button aria-label="Save" disabled type="submit">
        Save
      </Button>,
    )
    expect(html).toMatch(/^<button [^>]*type="submit"/)
    expect(html).not.toContain('type="button"')
    expect(html).toContain('aria-label="Save"')
    expect(html).toMatch(/<button[^>]* disabled(="")?[ >]/)
  })

  it("Button href forwards anchor attributes", () => {
    const html = renderToStaticMarkup(
      <Button href="/blueprint.md" download aria-label="Download the blueprint">
        Get
      </Button>,
    )
    expect(html).toMatch(/^<a /)
    expect(html).toMatch(/<a[^>]* download(="")?[ >]/)
    expect(html).toContain('aria-label="Download the blueprint"')
  })

  it("Button and SiteLink forward onClick in both branches", () => {
    const onClick = () => {}
    expect(
      (Button({ children: "x", onClick }) as { props: { onClick?: unknown } }).props.onClick,
    ).toBe(onClick)
    expect(
      (Button({ href: "/x", children: "x", onClick }) as { props: { onClick?: unknown } }).props
        .onClick,
    ).toBe(onClick)
    expect(
      (SiteLink({ href: "/x", children: "x", onClick }) as { props: { onClick?: unknown } }).props
        .onClick,
    ).toBe(onClick)
    expect(
      (
        SiteLink({ href: "https://x.test", children: "x", onClick }) as {
          props: { onClick?: unknown }
        }
      ).props.onClick,
    ).toBe(onClick)
  })

  it("SiteLink opens off-site hrefs in a new tab and never writes the arrow itself", () => {
    const external = renderToStaticMarkup(
      <SiteLink href="https://github.com/cacheplane/b4run">GitHub</SiteLink>,
    )
    expect(external).toBe(
      '<a href="https://github.com/cacheplane/b4run" target="_blank" rel="noopener noreferrer">GitHub<span class="sr-only"> (opens in a new tab)</span></a>',
    )
    const internal = renderToStaticMarkup(<SiteLink href="/docs/agents">Agents</SiteLink>)
    expect(internal).toBe('<a href="/docs/agents">Agents</a>')
    expect(external + internal).not.toContain("↗")
  })

  it("SiteLink forwards className and aria-current", () => {
    const html = renderToStaticMarkup(
      <SiteLink href="/docs" className="nav" aria-current="page">
        Docs
      </SiteLink>,
    )
    expect(html).toContain('class="nav"')
    expect(html).toContain('aria-current="page"')
  })

  it("SiteLink lets a caller target win over _blank and forces a plain anchor", () => {
    const self = renderToStaticMarkup(
      <SiteLink href="https://example.com" target="_self">
        Same tab
      </SiteLink>,
    )
    expect(self).toContain('target="_self"')
    expect(self).not.toContain('target="_blank"')
    expect(self).not.toContain("new tab")
    const file = renderToStaticMarkup(
      <SiteLink href="/llms.txt" target="_blank">
        llms.txt
      </SiteLink>,
    )
    expect(file).toBe(
      '<a href="/llms.txt" target="_blank">llms.txt<span class="sr-only"> (opens in a new tab)</span></a>',
    )
    expect(
      (SiteLink({ href: "/llms.txt", target: "_blank", children: "x" }) as { type: unknown }).type,
    ).toBe("a")
  })

  it("SiteLink renders mailto: as a plain anchor with no target", () => {
    const html = renderToStaticMarkup(<SiteLink href="mailto:hi@b4.run">Email</SiteLink>)
    expect(html).toBe('<a href="mailto:hi@b4.run">Email</a>')
  })

  it("Card is a link when given an href", () => {
    const link = renderToStaticMarkup(<Card href="/x">x</Card>)
    expect(link).toMatch(/^<a /)
    expect(link).toContain('data-ui="card"')
    expect(link).toContain('href="/x"')
    expect(renderToStaticMarkup(<Card>x</Card>)).toBe('<div data-ui="card">x</div>')
  })

  it("Icon renders a 24-grid svg with a size", () => {
    const html = renderToStaticMarkup(<Icon name="copy" />)
    expect(html).toMatch(
      /^<svg data-ui="icon" data-size="sm" viewBox="0 0 24 24" aria-hidden="true"/,
    )
    expect(renderToStaticMarkup(<Icon name="close" size="md" />)).toContain('data-size="md"')
  })

  it("every Icon name renders a glyph", () => {
    expect(ICON_NAMES.length).toBeGreaterThan(0)
    for (const name of ICON_NAMES) {
      const inner = /^<svg[^>]*>([\s\S]*)<\/svg>$/.exec(renderToStaticMarkup(<Icon name={name} />))
      expect(inner?.[1], name).toMatch(/^<(rect|path|polyline|circle|line)\b/)
    }
  })

  it("CopyCommand renders the light variant by default and the dark one on request", () => {
    const light = renderToStaticMarkup(<CopyCommand command="npm create b4-app@latest" />)
    expect(light).toMatch(/^<span data-ui="copy-command" data-variant="light"/)
    expect(light).toContain("<span>$</span> npm create b4-app@latest")
    expect(light).toContain('aria-label="Copy command: npm create b4-app@latest"')
    expect(renderToStaticMarkup(<CopyCommand command="x" variant="dark" />)).toContain(
      'data-variant="dark"',
    )
  })
})
