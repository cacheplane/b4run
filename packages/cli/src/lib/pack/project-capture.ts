import { isUtf8 } from "node:buffer"
import { createHash } from "node:crypto"
import { type BigIntStats, constants } from "node:fs"
import { lstat, mkdir, open, opendir, readdir, realpath, writeFile } from "node:fs/promises"
import { dirname, join, sep } from "node:path"
import {
  checkProjectPath,
  comparePaths,
  MAX_FILE_BYTES,
  MAX_PROJECT_BYTES,
  MAX_PROJECT_FILES,
  type ProjectFile,
  ProjectInputError,
  treeDigest,
} from "./project-tree.js"

const required = ["package.json", "package-lock.json", "b4.config.ts"]
const rootFiles = new Set([...required, "tsconfig.json", "AGENTS.md"])
const rootDirectories = new Set(["src", "test", "tests"])
const otherLock = /^(?:npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|deno\.lock)$/i
const excluded =
  /^(?:\.|(?:node_modules|workspace|dist|build|coverage|logs?|cache|credentials?|secrets?|keys?)(?:\.|$))/i
const sourceFile = /\.(?:[cm]?[jt]s|[jt]sx|json|txt|md)$/

function unchanged(path: string, before: BigIntStats, after: BigIntStats): void {
  if (
    before.dev !== after.dev ||
    before.ino !== after.ino ||
    before.mode !== after.mode ||
    before.size !== after.size ||
    before.mtimeNs !== after.mtimeNs ||
    before.ctimeNs !== after.ctimeNs ||
    before.nlink !== after.nlink
  ) {
    throw new ProjectInputError(
      `Project changed during capture at ${path || "."}. Retry with a stable project.`,
    )
  }
}

async function inventory(root: string) {
  const entries = new Map<string, BigIntStats>()
  const directories = [""]
  let count = 0
  let total = 0
  let visited = 0
  const start = await lstat(root, { bigint: true })
  if (!start.isDirectory()) throw new ProjectInputError("Select a project directory without links")
  entries.set("", start)
  for (const directory of directories) {
    const absolute = join(root, directory)
    if ((await realpath(absolute)) !== absolute)
      throw new ProjectInputError(`Remove linked directory ${directory}`)
    for await (const { name } of await opendir(absolute)) {
      if (++visited > MAX_PROJECT_FILES * 4)
        throw new ProjectInputError("Project traversal limit exceeded")
      const path = directory ? `${directory}/${name}` : name
      // Both policies have root fallback probes in dev. Omitting them would
      // silently change the application's access policy in a managed stage.
      if (!directory && /^(?:middleware|thread-access)\.[jt]s$/i.test(name)) {
        throw new ProjectInputError(
          `Move ${name} into src/ before packaging so the target can check it`,
        )
      }
      if (otherLock.test(name) || (directory && /^(?:package|package-lock)\.json$/i.test(name))) {
        throw new ProjectInputError(
          `Use one standalone package-lock.json and remove ${JSON.stringify(path)}`,
        )
      }
      if (/^src\/(?:app|tools)(?:\/|$)/.test(directory) && excluded.test(name)) {
        throw new ProjectInputError(
          `Reserved path in a route or tool directory. Rename or remove ${JSON.stringify(path)} before packaging.`,
        )
      }
      if (!directory ? !rootFiles.has(name) && !rootDirectories.has(name) : excluded.test(name))
        continue
      checkProjectPath(path)
      const info = await lstat(join(root, path), { bigint: true })
      if (info.isSymbolicLink()) throw new ProjectInputError(`Remove symbolic link ${path}`)
      if (!directory && rootDirectories.has(name) !== info.isDirectory()) {
        throw new ProjectInputError(`Unexpected project entry type at ${path}`)
      }
      if (info.isDirectory()) directories.push(path)
      else {
        if (!info.isFile())
          throw new ProjectInputError(`Only regular files are supported at ${path}`)
        if (!sourceFile.test(name)) continue
        if (info.nlink !== 1n) throw new ProjectInputError(`Remove hard link ${path}`)
        total += Number(info.size)
        if (
          ++count > MAX_PROJECT_FILES ||
          info.size > MAX_FILE_BYTES ||
          total > MAX_PROJECT_BYTES
        ) {
          throw new ProjectInputError(`Project file or byte limit exceeded at ${path}`)
        }
      }
      entries.set(path, info)
    }
  }
  return entries
}

async function readSource(root: string, path: string, expected: BigIntStats) {
  const absolute = join(root, path)
  if ((await realpath(absolute)) !== absolute) throw new ProjectInputError(`Remove link at ${path}`)
  const handle = await open(
    absolute,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  )
  try {
    unchanged(path, expected, await handle.stat({ bigint: true }))
    // Bound the read even if another process appends to an open file.
    const bytes = Buffer.alloc(Number(expected.size) + 1)
    let position = 0
    while (position < bytes.length) {
      const { bytesRead } = await handle.read(bytes, position, bytes.length - position, position)
      if (!bytesRead) break
      position += bytesRead
    }
    unchanged(path, expected, await handle.stat({ bigint: true }))
    if (position !== Number(expected.size))
      throw new ProjectInputError(`Project changed during capture at ${path}`)
    return bytes.subarray(0, position)
  } finally {
    await handle.close()
  }
}

// Stop obvious leaks in otherwise eligible files. Review is still required
// before any transfer. Never include a matched token or JSON excerpt in errors.
function checkText(path: string, bytes: Buffer): void {
  if (!isUtf8(bytes) || bytes.includes(0))
    throw new ProjectInputError(`Use a UTF-8 text file at ${path}`)
  const text = bytes.toString()
  if (
    /-----BEGIN [A-Z ]*PRIVATE KEY-----|_authToken\b|:\/\/[^\s/@]+@/i.test(text) ||
    /\b(?:sk-|lsv2_|gh[pousr]_|github_pat_|npm_|AKIA)[A-Za-z0-9_-]{16,}/.test(text) ||
    /(?:api[_-]?key|access[_-]?token|password|client[_-]?secret)["']?\s*[:=]\s*["'][^"']+["']/i.test(
      text,
    )
  ) {
    throw new ProjectInputError(`Remove possible credentials from ${path} and use secret bindings`)
  }
}

type ObjectValue = Record<string, unknown>

function record(value: unknown, file: string): ObjectValue {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new ProjectInputError(`Expected an object in ${file}`)
  return value as ObjectValue
}

function parse(file: string, data: Buffer): ObjectValue {
  try {
    return record(JSON.parse(data.toString()), file)
  } catch {
    throw new ProjectInputError(`Supply a valid JSON object in ${file}`)
  }
}

const lockFile = "package-lock.json"
const groups = ["dependencies", "optionalDependencies", "devDependencies", "peerDependencies"]
const packageName = /^(?:@[\w-][\w.-]*\/)?[\w-][\w.-]*$/
const registrySpec = /^(?:npm:((?:@[\w-][\w.-]*\/)?[\w-][\w.-]*)@)?([\w.*~^<>=| +-]+)$/
const exactVersion = /^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/

function checkLockedPackage(path: string, entry: ObjectValue) {
  const names = path.replace(/^node_modules\//, "").split("/node_modules/")
  const name = entry.name ?? names.at(-1)
  if (
    !path.startsWith("node_modules/") ||
    names.some((part) => !packageName.test(part)) ||
    typeof name !== "string" ||
    !packageName.test(name) ||
    entry.link ||
    typeof entry.version !== "string" ||
    !exactVersion.test(entry.version) ||
    entry.resolved !==
      `https://registry.npmjs.org/${name}/-/${name.split("/").at(-1)}-${entry.version}.tgz` ||
    typeof entry.integrity !== "string" ||
    !/^sha512-[A-Za-z0-9+/]{86}==$/.test(entry.integrity)
  ) {
    throw new ProjectInputError(
      "Regenerate package-lock.json with exact npm registry packages and SHA-512 integrity, without links",
    )
  }
}

function resolveLocked(packages: ObjectValue, parent: string, name: string) {
  let directory = parent
  while (directory) {
    const key = `${directory}/node_modules/${name}`
    if (Object.hasOwn(packages, key)) return packages[key]
    directory = directory.substring(0, directory.lastIndexOf("/node_modules/"))
  }
  return packages[`node_modules/${name}`]
}

function checkPackage(manifest: ObjectValue, lock: ObjectValue) {
  const packages = record(lock.packages, lockFile)
  const root = record(packages[""], lockFile)
  if (
    manifest.type !== "module" ||
    manifest.workspaces ||
    manifest.overrides ||
    root.workspaces ||
    (manifest.packageManager !== undefined &&
      (typeof manifest.packageManager !== "string" || !manifest.packageManager.startsWith("npm@")))
  ) {
    throw new ProjectInputError(
      "Use a standalone module package.json without workspaces or dependency overrides",
    )
  }
  if (
    lock.lockfileVersion !== 3 ||
    manifest.name !== root.name ||
    manifest.version !== root.version ||
    root.link ||
    root.hasInstallScript
  ) {
    throw new ProjectInputError(
      "Regenerate a standalone npm package-lock.json v3 matching package.json",
    )
  }
  if (manifest.scripts !== undefined) {
    const scripts = record(manifest.scripts, "package.json")
    for (const key of Object.keys(scripts)) {
      if (/^(?:pre|post)?(?:install|publish|prepare)$/.test(key))
        throw new ProjectInputError(`Remove package.json lifecycle script ${key}`)
    }
  }
  for (const [path, value] of Object.entries(packages)) {
    const entry = record(value, lockFile)
    if (path) checkLockedPackage(path, entry)
    for (const group of groups) {
      const deps = record(entry[group] ?? {}, lockFile)
      if (!path) {
        const declared = record(manifest[group] ?? {}, "package.json")
        if (
          Object.keys(deps).length !== Object.keys(declared).length ||
          Object.entries(declared).some(([name, spec]) => deps[name] !== spec)
        ) {
          throw new ProjectInputError(`Regenerate package-lock.json to match package.json ${group}`)
        }
      }
      for (const [name, spec] of Object.entries(deps)) {
        const selector = typeof spec === "string" ? registrySpec.exec(spec) : null
        if (!packageName.test(name) || !selector?.[2] || /^\.{1,2}$/.test(selector[2])) {
          throw new ProjectInputError(
            "Use npm registry dependency versions in package.json and package-lock.json",
          )
        }
        if (group === "peerDependencies" && entry.peerDependenciesMeta) {
          const meta = record(entry.peerDependenciesMeta, lockFile)
          if (meta[name] && record(meta[name], lockFile).optional === true) continue
        }
        const resolved = record(resolveLocked(packages, path, name), lockFile)
        if (
          (resolved.name ?? name) !== (selector[1] ?? name) ||
          (exactVersion.test(selector[2]) && resolved.version !== selector[2])
        ) {
          throw new ProjectInputError(
            "Regenerate package-lock.json to pin the declared dependencies",
          )
        }
      }
    }
  }
}

/**
 * Copy a trusted, stable project without evaluating it. The caller owns the
 * private empty stage and discards it on any error. Metadata checks detect
 * concurrent changes, they do not provide a filesystem snapshot.
 */
export async function captureProject(
  root: string,
  destination: string,
): Promise<{
  files: readonly ProjectFile[]
  treeSha256: string
}> {
  const projectRoot = await lstat(root, { bigint: true })
  const stageRoot = await lstat(destination, { bigint: true })
  if (
    !constants.O_NOFOLLOW ||
    !projectRoot.isDirectory() ||
    !stageRoot.isDirectory() ||
    (stageRoot.mode & 0o077n) !== 0n
  ) {
    throw new ProjectInputError(
      "Select a project directory and private stage on a platform supporting no-follow reads",
    )
  }
  const source = await realpath(root)
  const stage = await realpath(destination)
  if (
    stage === source ||
    stage.startsWith(source + sep) ||
    source.startsWith(stage + sep) ||
    (await readdir(stage)).length
  )
    throw new ProjectInputError("Use an empty staging directory outside the project")

  const before = await inventory(source)
  unchanged(".", projectRoot, before.get("") as BigIntStats)
  for (const path of required) {
    if (!before.has(path)) throw new ProjectInputError(`Add the required project file ${path}`)
  }
  const files: ProjectFile[] = []
  const contents = new Map<string, Buffer>()
  for (const [path, info] of before) {
    if (info.isDirectory()) continue
    const bytes = await readSource(source, path, info)
    checkText(path, bytes)
    contents.set(path, bytes)
    files.push({
      path,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      size: bytes.length,
      executable: (info.mode & 0o111n) !== 0n,
    })
  }
  const after = await inventory(source)
  if (before.size !== after.size)
    throw new ProjectInputError("Project inventory changed during capture")
  for (const [path, info] of before) {
    const current = after.get(path)
    if (!current) throw new ProjectInputError(`Project inventory changed at ${path}`)
    unchanged(path, info, current)
  }
  checkPackage(
    parse("package.json", contents.get("package.json") as Buffer),
    parse(lockFile, contents.get(lockFile) as Buffer),
  )
  files.sort(comparePaths)
  const treeSha256 = treeDigest(files)
  unchanged("stage", stageRoot, await lstat(stage, { bigint: true }))
  for (const { path, executable } of files) {
    const target = join(stage, path)
    await mkdir(dirname(target), { recursive: true, mode: 0o700 })
    await writeFile(target, contents.get(path) as Buffer, {
      flag: "wx",
      mode: executable ? 0o700 : 0o600,
    })
  }
  return { files, treeSha256 }
}
