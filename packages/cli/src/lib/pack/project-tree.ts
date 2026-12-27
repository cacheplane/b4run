import { createHash } from "node:crypto"

/** Controlled capture diagnostics contain no source excerpt or absolute path. */
export class ProjectInputError extends Error {}

export interface ProjectFile {
  readonly path: string
  readonly sha256: string
  readonly size: number
  readonly executable: boolean
}

export const MAX_PROJECT_FILES = 10_000
export const MAX_FILE_BYTES = 16 * 1024 * 1024
export const MAX_PROJECT_BYTES = 64 * 1024 * 1024

// The project format permits route groups and dynamic parameters in addition
// to the portable workspace alphabet. Never canonicalize a path by renaming it.
export function checkProjectPath(path: string): void {
  if (typeof path !== "string" || path.length > 1024 || !/^[A-Za-z0-9._ /[\]()-]+$/.test(path)) {
    throw new ProjectInputError(
      `Project path must use 1–1024 portable ASCII characters: ${JSON.stringify(path)}`,
    )
  }
  for (const part of path.split("/")) {
    if (
      !part ||
      part.length > 255 ||
      /^ |[ .]$| {2}/.test(part) ||
      /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(part)
    ) {
      throw new ProjectInputError(`Invalid portable project path segment in ${path}`)
    }
  }
}

export function comparePaths(left: ProjectFile, right: ProjectFile): number {
  return left.path < right.path ? -1 : left.path > right.path ? 1 : 0
}

// Sort by case-folded *segments* so every prefix forms one consecutive run.
// Retain only the previous path, even for thousands of deeply nested files.
function checkConflicts(files: readonly ProjectFile[]): void {
  const keys = files.map(({ path }) => ({ path, key: path.toLowerCase().replaceAll("/", "\0") }))
  keys.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  let previous: string[] = []
  for (const { path } of keys) {
    const parts = path.split("/")
    for (const [i, part] of previous.entries()) {
      const next = parts[i]
      if (next?.toLowerCase() !== part.toLowerCase()) break
      if (next !== part || i + 1 === previous.length) {
        throw new ProjectInputError(`Project path conflict: ${previous.join("/")} and ${path}`)
      }
    }
    previous = parts
  }
}

/** b4-project-tree-v1 includes the executable bit but no filesystem metadata. */
export function treeDigest(files: readonly ProjectFile[]): string {
  if (files.length > MAX_PROJECT_FILES)
    throw new ProjectInputError("Project file count limit exceeded")
  let total = 0
  for (const { path, size, sha256, executable } of files) {
    checkProjectPath(path)
    if (
      !Number.isSafeInteger(size) ||
      size < 0 ||
      size > MAX_FILE_BYTES ||
      total + size > MAX_PROJECT_BYTES
    )
      throw new ProjectInputError(`Project byte limit exceeded or invalid size: ${path}`)
    total += size
    if (
      typeof sha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(sha256) ||
      typeof executable !== "boolean"
    ) {
      throw new ProjectInputError(`Invalid project digest or executable bit: ${path}`)
    }
  }
  checkConflicts(files)
  const hash = createHash("sha256").update("b4-project-tree-v1\n")
  for (const file of [...files].sort(comparePaths)) {
    hash.update(`${file.path}\t${file.sha256}\t${file.size}\t${file.executable ? 1 : 0}\n`)
  }
  return hash.digest("hex")
}
