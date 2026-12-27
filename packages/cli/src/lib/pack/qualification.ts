import { createHash } from "node:crypto"
import { constants } from "node:fs"
import { open, readdir } from "node:fs/promises"
import { join } from "node:path"
import { readCliVersion } from "../signals/cli-version.js"
import { comparePaths, MAX_FILE_BYTES, type ProjectFile, treeDigest } from "./project-tree.js"

const sha256 = (data: Buffer | string) => createHash("sha256").update(data).digest("hex")

// Account for every output byte independently of the emitter. A project can
// write files at import time, even when its author didn't intend to do so.
export async function qualifyStage(
  root: string,
  source: readonly ProjectFile[],
  graphs: Record<string, string>,
  toolSchemas: readonly string[] = [],
) {
  const expected = new Set([
    ...source.map((f) => f.path),
    "langgraph.json",
    ".b4/build/auth.ts",
    ...toolSchemas,
    ...Object.values(graphs).map((ref) => ref.slice(2, -":graph".length)),
  ])
  const dirs = new Set<string>()
  for (const path of expected) {
    for (let i = path.indexOf("/"); i !== -1; i = path.indexOf("/", i + 1))
      dirs.add(path.slice(0, i))
  }
  const files: ProjectFile[] = []
  async function visit(prefix: string) {
    for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
      const path = prefix + entry.name
      if (entry.isDirectory() && dirs.delete(path)) {
        await visit(`${path}/`)
        continue
      }
      if (!entry.isFile() || !expected.delete(path)) throw new Error("Unexpected stage entry")
      const handle = await open(join(root, path), constants.O_RDONLY | constants.O_NOFOLLOW)
      try {
        const info = await handle.stat()
        if (!info.isFile() || info.nlink !== 1 || info.size > MAX_FILE_BYTES)
          throw new Error("Invalid stage file")
        const data = await handle.readFile()
        files.push({
          path,
          sha256: sha256(data),
          size: data.length,
          executable: (info.mode & 0o111) !== 0,
        })
      } finally {
        await handle.close()
      }
    }
  }
  await visit("")
  const treeSha256 = treeDigest(source)
  const sourcePaths = new Set(source.map((f) => f.path))
  if (expected.size || treeDigest(files.filter((f) => sourcePaths.has(f.path))) !== treeSha256)
    throw new Error("Changed source")
  const recipeSha256 = sha256(
    JSON.stringify({
      profile: "b4-langsmith-pack-v1",
      node: process.versions.node,
      cli: readCliVersion(),
      lock: source.find((f) => f.path === "package-lock.json")?.sha256,
    }),
  )
  return {
    schema: "b4-langsmith-pack-v1",
    target: "langsmith",
    nodeVersion: "24",
    treeSha256,
    recipeSha256,
    stageSha256: treeDigest(files),
    graphs,
    auth: true,
    verification: "unverified",
    files: files.sort(comparePaths),
  }
}
