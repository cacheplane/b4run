import { expect, it } from "vitest"
import { inspectCandidate } from "../src/review/inspect.ts"
import { fixtureContext } from "./fixture-context.ts"

it("uses captured source identity and ignores mutable Git metadata", async () => {
  const { ctx, current } = await fixtureContext()
  current[".git/HEAD"] = "forged baseline"
  const result = await inspectCandidate(ctx)
  expect(result.candidate.workspaceId).toBe("operation")
  expect(result.candidate.sourceDigest).toBe("captured")
  expect(Object.keys(result.candidate.changes)).toEqual(["src/cli.ts"])
  expect(result.initial.image).toBe("sha256:image")
})
it("rejects same-byte source symlinks and redirected dependencies", async () => {
  for (const path of ["src/cli.ts", "node_modules"]) {
    const { ctx, links } = await fixtureContext()
    links[path] = "/other"
    await expect(inspectCandidate(ctx)).rejects.toThrow()
  }
})
it("rejects altered fixture identity, tests, added and deleted files", async () => {
  for (const change of [
    (files: Record<string, string>) => {
      files["project.json"] = '{"id":"nullable-inputs"}'
    },
    (files: Record<string, string>) => {
      files["test/cli.test.ts"] = "pass"
    },
    (files: Record<string, string>) => {
      files["src/extra.ts"] = "extra"
    },
    (files: Record<string, string>) => {
      delete files["package.json"]
    },
  ]) {
    const { ctx, current } = await fixtureContext()
    change(current)
    await expect(inspectCandidate(ctx)).rejects.toThrow()
  }
})
