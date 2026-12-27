import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { describe, expect, it } from "vitest"
import { type ProjectFile, treeDigest } from "../src/lib/pack/project-tree.ts"

function file(path: string, bytes = "", executable = false): ProjectFile {
  return {
    path,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    size: Buffer.byteLength(bytes),
    executable,
  }
}

describe("b4-project-tree-v1", () => {
  const fixture = (name: string) =>
    readFile(new URL(`../../../test/agent-releases/${name}.json`, import.meta.url), "utf8")

  it.each([
    ["v1", "/hello#agent"],
    ["v2", "hello"],
  ])("reconstructs the shared %s report and config bytes", async (version, hostedKey) => {
    const { schema, files, treeSha256, stageSha256, graphs } = JSON.parse(
      await fixture(`qualification-${version}`),
    )
    const config = await fixture(`langgraph-${version}`)
    const entry = "./.b4/build/hello.ts:graph"
    expect(schema).toBe(`b4-langsmith-pack-${version}`)
    expect(graphs).toEqual({ "/hello#agent": entry })
    expect(JSON.parse(config).graphs).toEqual({ [hostedKey]: entry })
    const stage = files.map(({ path }: ProjectFile) =>
      file(path, path === "langgraph.json" ? config : path),
    )
    expect(stage).toEqual(files)
    expect(treeDigest(stage)).toBe(stageSha256)
    expect(
      treeDigest(
        stage.filter(
          ({ path }: ProjectFile) => !path.startsWith(".b4/") && path !== "langgraph.json",
        ),
      ),
    ).toBe(treeSha256)
  })

  it("reconstructs the shared tree vector", async () => {
    const vector = JSON.parse(await fixture("tree-v1"))
    expect(
      treeDigest(
        vector.files.map(([path, bytes, mode]: [string, string, number]) =>
          file(path, bytes, mode === 1),
        ),
      ),
    ).toBe(vector.treeSha256)
  })

  it("matches the cross-language vector and is independent of traversal order", () => {
    const route = file("src/app/(docs)/[topic]/index.ts", "export {}\n", true)
    const pkg = file("package.json", "{}\n")
    const expected = "8fd4cf73b0ba12e68bcffd745327f4cf8c4bbdcf36e386b1daef4e0192b16ca7"
    const inputs = Object.freeze([route, pkg])
    expect(treeDigest(inputs)).toBe(expected)
    expect(treeDigest([pkg, route])).toBe(expected)
    expect(treeDigest([pkg, { ...route, executable: false }])).not.toBe(expected)
  })

  it.each([
    "",
    ".",
    "../app",
    "src/../app",
    "src/./app",
    "src//app",
    "/absolute",
    "a\\b",
    "a:b",
    "src/CON.ts",
    "src/com1",
    "src/aux.txt",
    "café",
    "cafe\u0301",
    "a.",
    "src/ a.ts",
    "src/a  b",
    "a\t",
    "a\n",
    "a".repeat(256),
  ])("rejects non-portable path %j", (path) => {
    expect(() => treeDigest([file(path)])).toThrow(/path/i)
  })

  it.each([
    ["one", "one"],
    ["src/A.ts", "src/a.ts"],
    ["s/A/B/c", "s/a/B/d"],
    ["s/a", "s/a/b"],
    ["s/a/b", "s/A"],
  ])("rejects tree conflicts between %s and %s", (left, right) => {
    expect(() => treeDigest([file(left), file(right)])).toThrow(/conflict/i)
  })

  it("validates mode, digest, byte counts and budgets before encoding", () => {
    const entry = file("a.ts")
    for (const field of [
      { sha256: "G".repeat(64) },
      { sha256: "0" },
      { size: -1 },
      { size: 1.2 },
      { size: 16 * 1024 * 1024 + 1 },
      { executable: 0 },
    ]) {
      expect(() => treeDigest([{ ...entry, ...field } as ProjectFile])).toThrow()
    }
    expect(() => treeDigest(Array.from({ length: 10_001 }, (_, i) => file(String(i))))).toThrow(
      /limit/i,
    )
    const large = Array.from({ length: 4 }, (_, i) => ({
      ...entry,
      path: String(i),
      size: 16 * 1024 * 1024,
    }))
    expect(() => treeDigest(large)).not.toThrow()
    expect(() => treeDigest([...large, file("extra", "x")])).toThrow(/limit/i)
  })
})
