// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { readDetail } from "../../../../lib/api/read.mjs"
import { ApiPage } from "./ApiPage"
import { ApiSymbol } from "./ApiSymbol"

const render = (path = "") => renderToStaticMarkup(<ApiPage href={`/docs/api${path}`} />)
describe("API page content before hydration", () => {
  it("preserves package notes alongside longer source documentation", () => {
    expect(render("/ag-ui/~/view/approvalArgsRows")).toContain("80 characters")
  })
  it("uses plain labels in linked rows and keeps links on the symbol page", () => {
    const cli = render("/cli")
    expect(cli).toContain("Re-export the @b4run/core configuration type")
    expect(cli).not.toContain("](/docs/api/core#b4runcore)")
    expect(render("/cli/B4Config")).toContain('href="/docs/api/core#b4runcore"')
  })
  it("links packages, entrypoints and exports without scripts", () => {
    expect(render()).toContain('href="/docs/api/sdk"')
    const sdk = render("/sdk")
    expect(sdk).toContain('href="/docs/api/sdk/agent"')
    expect(sdk).toContain('href="/docs/api/sdk/~/testing"')
    const testing = render("/sdk/~/testing")
    expect(testing).toContain('href="/docs/api/sdk/~/testing/scenarios"')
    expect(testing).not.toContain('href="/docs/api/sdk/agent"')
    expect(render("/generated-routes")).toContain("B4RouteParams")
  })
  it("links signature types and source, with type-only imports and member anchors", () => {
    const agent = render("/sdk/agent")
    expect(agent).toContain('href="/docs/api/sdk/AgentConfig"')
    expect(agent).toContain("github.com/cacheplane/b4run/blob/main/packages/sdk/")
    expect(agent).toContain('id="parameters"')
    const config = render("/sdk/AgentConfig")
    const page = new DOMParser().parseFromString(config, "text/html")
    expect(page.querySelector("pre code")?.textContent).toContain("import type")
    expect(config).toContain('id="members"')
    expect(config).not.toContain('id="parameters"')
  })

  it("keeps overload order and renders documentation as data", () => {
    const agent = readDetail("/docs/api/sdk/agent")
    if (!agent) throw new Error("Missing SDK agent")
    const { source: _, ...base } = agent
    const out = renderToStaticMarkup(
      <ApiSymbol
        entryHref="/docs/api/sdk"
        version="0.1.0"
        guide="/docs/agents"
        detail={{
          ...base,
          signatures: ["agent(first: string)", "agent(second: number)"],
          examples: ["agent('sample')"],
          deprecated: "Use [another](javascript:unsafe) <script>alert(1)</script>",
          throws: ["Invalid input"],
        }}
      />,
    )
    expect(out).toMatch(/first: string[\s\S]*second: number/)
    expect(out).toContain('id="examples"')
    expect(out).toContain("Invalid input")
    expect(out).toContain("Deprecated")
    expect(out).not.toContain("View source")
    expect(out).not.toContain("<script>")
    expect(out).not.toContain('href="javascript:')
  })
})
