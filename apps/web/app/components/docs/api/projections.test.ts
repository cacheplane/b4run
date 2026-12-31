import { describe, expect, it } from "vitest"
import { pageMarkdown, topicMarkdown } from "../../../../lib/api/markdown.mjs"
import { index, readDetail } from "../../../../lib/api/read.mjs"

describe("API projections", () => {
  it("resolves only registered addresses", () => {
    expect(readDetail("/docs/api/sdk/agent")?.name).toBe("agent")
    expect(readDetail("/docs/api/sdk/../../package.json")).toBeUndefined()
    expect(pageMarkdown("/docs/api/sdk/~/testing")).toContain("scenarios")
    expect(pageMarkdown("/docs/api/sdk/agent")).toContain("AgentConfig")
    expect(pageMarkdown("/docs/api/ag-ui/~/view/approvalArgsRows")).toContain("80 characters")
  })
  it("folds public subpaths into one offline topic", () => {
    const sdk = topicMarkdown("/docs/api/sdk", "# @b4run/sdk")
    expect(sdk).toContain("@b4run/sdk/testing")
    expect(sdk).toContain("Subagents")
    expect(sdk).toContain('model: "gpt-5.4-mini"')
    expect(pageMarkdown("/docs/api/sdk/agent")).toContain("positive safe integer")
    expect(sdk).not.toContain("@b4run/sdk/internal/")
    expect(topicMarkdown("/docs/agents", "guide")).toBe("guide")
    expect(new Set(index.symbols.map((s) => s.href)).size).toBe(index.symbols.length)
  })
})
