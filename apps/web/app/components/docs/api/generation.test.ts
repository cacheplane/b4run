import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { resolve } from "node:path"
import ts from "typescript6"
import { expect, it } from "vitest"
import { docs } from "../../../../scripts/api-reference/docs.mjs"
import { extract } from "../../../../scripts/api-reference/extract.mjs"
import { bind, containsLocalPath, publish } from "../../../../scripts/api-reference/generate.mjs"
import { link } from "../../../../scripts/api-reference/links.mjs"
import { registry, root as repository } from "../../../../scripts/api-reference/registry.mjs"

it("distinguishes a checkout path from a public URL with a similar name", () => {
  const record = (text: string) => JSON.stringify({ text })
  expect(containsLocalPath(record("/docs/api/workspace/FilesystemBackend"), "/work")).toBe(false)
  expect(containsLocalPath(record("C:\\work\\sdk.ts"), "C:\\work")).toBe(true)
  expect(containsLocalPath(record("/work"), "/work")).toBe(true)
  expect(containsLocalPath(record("import('/work/packages/sdk')"), "/work")).toBe(true)
  expect(containsLocalPath(record("node_modules/lib/index.d.ts"), "/work")).toBe(true)
})

it("parses examples and deprecations as data, excluding private notes and unsafe links", () => {
  const parsed = docs(`/** Public {@link javascript:alert(1) | click}
 * @deprecated Use next.
 * @example
 * \`\`\`ts
 * next()
 * \`\`\`
 * @privateRemarks Secret
 */`)
  expect(parsed.deprecated).toBe("Use next.")
  expect(parsed.examples).toEqual(["next()"])
  expect(JSON.stringify(parsed)).not.toMatch(/javascript:|Secret/)
})

it("checks changed, missing and orphaned files without modifying the snapshot", () => {
  const root = mkdtempSync(resolve(tmpdir(), "api-test-"))
  try {
    const target = resolve(root, "generated")
    const records = new Map([
      ["index.json", "old"],
      ["symbols/a.json", "A"],
    ])
    publish(records, target, false)
    const file = resolve(target, "index.json")
    writeFileSync(file, "new")
    expect(() => publish(records, target, true)).toThrow("index.json")
    expect(readFileSync(file, "utf8")).toBe("new")
    writeFileSync(file, "old")
    rmSync(resolve(target, "symbols/a.json"))
    expect(() => publish(records, target, true)).toThrow("symbols/a.json")
    publish(records, target, false)
    writeFileSync(resolve(target, "extra"), "")
    expect(() => publish(records, target, true)).toThrow("extra")
    publish(records, target, false)
    publish(records, target, true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it("resolves overloads, merged namespaces, type aliases and defaults through a declaration fixture", async () => {
  const stage = mkdtempSync(resolve(tmpdir(), "api-fixture-"))
  try {
    const fixture = readFileSync(
      resolve(repository, "apps/web/scripts/api-reference/fixtures/public.d.ts.txt"),
      "utf8",
    )
    const entry = (await registry()).entries.find((e) => e.importPath === "@b4run/sdk")
    if (!entry) throw new Error("Missing SDK entry")
    const path = resolve(stage, "index.d.ts")
    writeFileSync(path, fixture)
    const models = extract(stage, { [entry.importPath]: [path] })(entry)
    const source = resolve(repository, "packages/sdk/src/fixture.d.ts")
    const file = ts.createSourceFile(source, fixture, ts.ScriptTarget.Latest, true)
    const options = { noLib: true, types: [] }
    const checker = ts
      .createProgram([source], options, {
        ...ts.createCompilerHost(options),
        getSourceFile: (name) => (name === source ? file : undefined),
      })
      .getTypeChecker()
    const module = checker.getSymbolAtLocation(file)
    if (!module) throw new Error("No module")
    const bindings = bind(entry, checker.getExportsOfModule(module), checker, models)
    link(bindings, checker)
    const records = Object.fromEntries(bindings.map((b) => [b.detail.name, b.detail]))
    const convert = records.convert
    expect(convert?.signatures).toEqual([
      expect.stringContaining("value: string"),
      expect.stringContaining("value: number"),
      expect.stringContaining("namespace convert"),
    ])
    expect(convert?.parameters[0]?.description).toBe("The input.")
    expect(convert?.throws).toEqual(["When the input is empty."])
    expect(convert?.members.find((m) => m.name === "Options.limit")?.description).toBe("Default: 1")
    expect(records.Alias?.aliases).toContain("/docs/api/sdk/Example")
    expect(records.Alias?.signatures[0]).toContain("class Alias")
    expect(records.TypeAlias?.importStatement).toContain("import type { TypeAlias }")
    expect(records.default?.importStatement).toContain("import defaultExport from")
    expect(records.Example?.members.map((m) => m.name)).toEqual(["constructor", "call"])
    expect(records.Color?.members.map((m) => m.name)).toEqual(["Red", "Green"])
    expect(JSON.stringify(records)).not.toMatch(/secret|auth|debug/)
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}, 15000)
