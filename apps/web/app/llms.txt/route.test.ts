import { describe, expect, it } from "vitest"
import { API_REFERENCE_PAGES } from "../components/docs/api-reference-pages"
import { GET } from "./route"

const EXPECTED_MAP_LINKS = [
  ["Getting Started", "/docs/getting-started"],
  ["Memory", "/docs/memory"],
  ["Agent Protocol", "/docs/dev-server/agent-protocol"],
  ["Fixtures and Recording", "/docs/testing-agents/fixtures"],
  ["Persistence and Tenancy", "/docs/persistence"],
  ["Production Topology", "/docs/production-topology"],
  ["Security Architecture", "/docs/security-architecture"],
  ["Deployment Options", "/docs/deployment"],
  ["Configuration Reference", "/docs/configuration"],
  ["API Reference", "/docs/api"],
] as const
const FINAL_PR2_API_HREFS = [
  "/docs/api/permissions",
  "/docs/api/workspace",
  "/docs/api/sandbox",
  "/docs/api/langgraph",
  "/docs/api/langchain",
  "/docs/api/sqlite-storage",
] as const

describe("compact LLM documentation route", () => {
  it("publishes the curated application-developer documentation map", async () => {
    const body = await (await GET()).text()
    const start = body.indexOf("## Documentation map")
    const end = body.indexOf("\n## ", start + 1)
    const documentationMap = body.slice(start, end === -1 ? undefined : end)

    expect(start).toBeGreaterThanOrEqual(0)
    for (const [label, href] of EXPECTED_MAP_LINKS) {
      expect(documentationMap).toContain(`- [${label}](https://b4.run${href})`)
    }
    expect(documentationMap).toContain("[CLI Reference](https://b4.run/docs/cli)")
    expect(documentationMap).toContain("[Embed the Runtime](https://b4.run/docs/embedding)")
  })

  it("opens by naming both products", async () => {
    const body = await (await GET()).text()
    const opening = body.slice(0, body.indexOf("\n## "))
    expect(opening).toContain("Agent Workspace is a Mac app")
    expect(opening).toContain("Agents run on that Mac, not in the cloud.")
    expect(opening).toContain("The framework is a TypeScript framework for production agents")
    expect(opening).toContain("A hub stores your conversations")
    expect(opening).toContain("run your own with Docker Compose or a Helm chart")
    expect(body).toContain("Agent Workspace: https://b4.run/app\n")
  })

  it("preserves the compact runtime exposure and cancellation warnings", async () => {
    const body = await (await GET()).text()

    expect(body).toContain(
      "Any non-local exposure requires reverse-proxy or platform authentication",
    )
    expect(body).toContain("POST /runs/:run_id/cancel")
    expect(body).toContain("its run/cancel registry is isolate-local")
  })

  it("keeps the API hub compact instead of listing detailed reference leaves", async () => {
    const body = await (await GET()).text()
    expect(body).toContain("https://b4.run/docs/api")
    for (const page of API_REFERENCE_PAGES) {
      expect(body).not.toContain(`https://b4.run${page.href}`)
    }
    for (const href of FINAL_PR2_API_HREFS) {
      expect(body).not.toContain(`https://b4.run${href}`)
    }
  })
})
