import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { createElement, Fragment } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { API_REFERENCE_PAGES, PACKAGE_CATALOG } from "../api-reference"
import { ApiPageNav } from "./ApiPageNav"
import { renderApiTable, renderProseTable } from "./ApiTable"
import { API_GROUPS, apiSiblingsFor, GENERATED_ROUTES_ENTRY, ORDERED_API_PAGES } from "./api-groups"

let pathname = "/docs/api/sdk"
vi.mock("next/navigation", () => ({ usePathname: () => pathname }))

const docs = join(import.meta.dirname, "../../../../content/docs")

/** The React children MDX passes to `table` for a Markdown table. */
function table(head: readonly string[], ...rows: readonly (readonly React.ReactNode[])[]) {
  return [
    <thead key="head">
      <tr>
        {head.map((cell) => (
          <th key={cell}>{cell}</th>
        ))}
      </tr>
    </thead>,
    "\n",
    <tbody key="body">
      {rows.map((row, r) => (
        <tr key={String(r)}>
          {row.map((cell, c) => (
            <td key={String(c)}>{cell}</td>
          ))}
        </tr>
      ))}
    </tbody>,
  ]
}
const html = (node: React.ReactNode) => renderToStaticMarkup(createElement(Fragment, null, node))

describe("package index groups", () => {
  it("places every published package and the generated surface exactly once", () => {
    const grouped = API_GROUPS.flatMap(({ names }) => [...names]).sort()
    const published = [
      ...PACKAGE_CATALOG.map(({ packageName }) => packageName),
      GENERATED_ROUTES_ENTRY.name,
    ].sort()
    expect(grouped).toEqual(published)
  })

  it("orders every focused page, with neighbours that agree", () => {
    expect(ORDERED_API_PAGES.map(({ href }) => href).sort()).toEqual(
      API_REFERENCE_PAGES.map(({ href }) => href).sort(),
    )
    for (const [index, page] of ORDERED_API_PAGES.entries()) {
      expect(apiSiblingsFor(page.href).next).toBe(ORDERED_API_PAGES[index + 1])
      expect(apiSiblingsFor(page.href).prev).toBe(ORDERED_API_PAGES[index - 1])
    }
  })

  it("opens every package page with the purpose its index row shows", () => {
    const purposes = new Map<string, string>([
      ...PACKAGE_CATALOG.map(({ packageName, purpose }) => [packageName, purpose] as const),
      [GENERATED_ROUTES_ENTRY.name, GENERATED_ROUTES_ENTRY.purpose],
    ])
    for (const { href, surfaceName } of API_REFERENCE_PAGES) {
      const source = readFileSync(join(docs, `${href.slice("/docs/".length)}.mdx`), "utf8")
      expect(source.split("\n").slice(0, 3)).toEqual([
        `# ${surfaceName}`,
        "",
        purposes.get(surfaceName),
      ])
    }
  })
})

describe("API tables", () => {
  it("keeps every catalog fact and the anchor of a package without its own page", () => {
    const out = html(
      renderApiTable(
        table(
          [
            "Package",
            "Purpose",
            "Audience",
            "Stability",
            "Surfaces",
            "Artifact boundaries",
            "README",
            "Reference",
            "Guide",
          ],
          [
            <code key="a">@b4run/sdk</code>,
            "Author things.",
            "application",
            "supported",
            [<code key="1">@b4run/sdk</code>, <br key="b" />, <code key="2">@b4run/sdk/pure</code>],
            ["first boundary", <br key="b" />, "second boundary"],
            <a key="r" href="https://example.test/readme">
              README
            </a>,
            <a key="f" href="/docs/api/sdk">
              Reference
            </a>,
            <a key="g" href="/docs/agents">
              Guide
            </a>,
          ],
          [
            [<span key="s" id="b4rundevkit" />, <code key="c">@b4run/devkit</code>],
            "Internal.",
            "internal",
            "internal",
            <code key="1">@b4run/devkit</code>,
            "internal only",
            <a key="r" href="https://example.test/devkit">
              README
            </a>,
            <a key="f" href="/docs/api#b4rundevkit">
              Reference
            </a>,
            <a key="g" href="/docs/getting-started">
              Guide
            </a>,
          ],
        ),
      ),
    )
    expect(out).toMatch(/<a [^>]*href="\/docs\/api\/sdk"/)
    expect(out).toContain('href="/docs/api/generated-routes"')
    for (const fact of [
      "Author things.",
      "@b4run/sdk/pure",
      "first boundary",
      "second boundary",
      "2 surfaces",
      "1 surface",
      "Audience: application. Stability: supported.",
      'href="https://example.test/readme"',
      'href="/docs/agents"',
    ])
      expect(out).toContain(fact)
    expect(out).toContain('id="b4rundevkit"')
    expect(out).not.toContain('href="/docs/api#b4rundevkit"')
  })

  it("renders exports, fields and errors as definition rows", () => {
    const exports = html(
      renderApiTable(
        table(
          ["Generated export", "Responsibility"],
          ["B4RoutePath", "Union of discovered route pathnames."],
        ),
      ),
    )
    expect(exports).toContain("<dt>B4RoutePath</dt><dd>Union of discovered route pathnames.</dd>")
    const fields = html(
      renderApiTable(
        table(
          ["Field", "Type", "Required", "Description"],
          ["model", "string", "yes", "The model."],
          ["retry", "Retry", "no", "Retries."],
          ["app", "App", '"hono"', "Only there."],
        ),
      ),
    )
    expect(fields).toMatch(/model<span[^>]*>required/)
    expect(fields).toMatch(/retry<span[^>]*>optional/)
    expect(fields).toMatch(/app<span[^>]*>&quot;hono&quot;/)
    const errors = html(
      renderApiTable(
        table(
          ["Code", "Meaning", "Docs"],
          [
            "B4_E1001",
            "Invalid",
            <a key="d" href="/docs/tools">
              /docs/tools
            </a>,
          ],
          ["B4_E5001", "Mismatch", "None"],
        ),
      ),
    )
    expect(errors).toContain('href="/docs/tools"')
    expect(errors).not.toContain("None")
  })

  it("labels compatibility cells for the stacked layout and keeps table roles", () => {
    const out = html(
      renderApiTable(
        table(
          ["Surface", "Runtime", "Purity", "Audience", "Stability"],
          ["x", "edge-safe", "a", "b", "c"],
        ),
      ),
    )
    expect(out).toContain('role="table"')
    expect(out).toMatch(/<td role="cell" data-label="Runtime">edge-safe<\/td>/)
  })

  it("carries a column's Markdown alignment into a stacking table", () => {
    const out = html(
      renderProseTable([
        <thead key="head">
          <tr>
            <th>Signal</th>
            <th style={{ textAlign: "right" }}>Weight</th>
            <th>Use</th>
          </tr>
        </thead>,
        <tbody key="body">
          <tr>
            <td>a</td>
            <td style={{ textAlign: "right" }}>2</td>
            <td>b</td>
          </tr>
        </tbody>,
      ]),
    )
    expect(out).toContain('scope="col" data-align="right">Weight</th>')
    expect(out).toContain('data-label="Weight" data-align="right">2</td>')
    expect(out).toContain('data-label="Use">b</td>')
  })

  it("stacks a table of two columns only when a cell is too long for half a phone", () => {
    const stacks = (cell: string) =>
      html(renderProseTable(table(["Name", "Meaning"], ["a", cell]))).includes("data-prose-stack")
    expect(stacks("Runs the agent")).toBe(false)
    expect(stacks("Runs the agent, then waits for the reader to answer it")).toBe(true)
    expect(stacks("createPostgresPermissionsStore")).toBe(true)
  })

  it("leaves other tables to the generic prose table", () => {
    expect(renderApiTable(table(["Anything", "Else"], ["a", "b"]))).toBeNull()
    expect(renderApiTable(undefined)).toBeNull()
  })

  it("recognises every table the reference and error pages use", () => {
    const files = [
      join(docs, "api.mdx"),
      join(docs, "errors.mdx"),
      ...readdirSync(join(docs, "api")).map((file) => join(docs, "api", file)),
    ]
    const heads = files.flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(/^\|(.+)\|\n\| ?-/gm)].map((match) =>
        (match[1] ?? "").split("|").map((cell) => cell.trim()),
      ),
    )
    expect(new Set(heads.map((head) => head.join("|")))).toEqual(
      new Set([
        "Package|Purpose|Audience|Stability|Surfaces|Artifact boundaries|README|Reference|Guide",
        "Code|Meaning|Docs",
        "Surface|Runtime|Purity|Audience|Stability",
        "Field|Type|Required|Description",
        "Surface|Kind|Audience|Stability",
        "Generated export|Responsibility",
      ]),
    )
    for (const head of heads) expect(renderApiTable(table(head)), head.join("|")).not.toBeNull()
  })
})

describe("package page navigation", () => {
  const at = (path: string) => {
    pathname = path
    return html(<ApiPageNav />)
  }
  it("links the neighbours, and the index at either end", () => {
    expect(at("/docs/api/cli")).toMatch(/href="\/docs\/api\/sdk".*href="\/docs\/api\/core"/)
    expect(at(ORDERED_API_PAGES[0]?.href ?? "")).toContain('href="/docs/api"')
    expect(at(ORDERED_API_PAGES.at(-1)?.href ?? "")).toContain('href="/docs/api"')
  })
  it("is absent from the index itself", () => {
    expect(at("/docs/api")).toBe("")
  })
})
