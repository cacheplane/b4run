import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { expect, it } from "vitest"
import type { ApiIndex, Detail } from "../../../../lib/api/model"

it("extracts generic and re-exported APIs including Angular secondary entrypoints", () => {
  const root = resolve(import.meta.dirname, "../../../../generated/api")
  const index: ApiIndex = JSON.parse(readFileSync(resolve(root, "index.json"), "utf8"))
  const details = (path: string, name: string): Detail => {
    const item = index.symbols.find((x) => x.importPath === path && x.name === name)
    if (!item) throw new Error(`missing ${name}`)
    return JSON.parse(readFileSync(resolve(root, item.file), "utf8"))
  }
  const resume = details("@b4run/ag-ui/view", "toResumeEntries")
  expect(resume.examples[0]).toContain("const result = toResumeEntries")
  expect(resume.summary).not.toContain("const result")
  const agent = details("@b4run/sdk", "agent")
  expect(agent.signatures.join("")).toMatch(/agent</)
  expect(agent.examples[0]).toContain("export default agent(")
  expect(agent.throws?.[0]).toContain("maxOutputTokens")
  expect(agent.parameters[0]?.description).toContain("system prompt")
  expect(agent.links.AgentConfig).toBe("/docs/api/sdk/AgentConfig")
  expect(details("@b4run/sdk/pure", "pureJoin").source).toBe("packages/sdk/src/pure/path.ts")
  expect(details("@b4run/ag-ui/angular/events", "B4TurnsStore").source).toContain("turns-store.ts")
})
