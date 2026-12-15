import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import {
  copyFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs"
import { dirname, isAbsolute, join, relative, sep } from "node:path"
import { isDeepStrictEqual } from "node:util"
import { AGENT_PROTOCOL_DEFINITIONS } from "../../packages/sdk/src/agent-protocol/schema.ts"
import { publishWorkspace, startLocalRegistry } from "../harness/local-registry.ts"
import { runPackagedCommand } from "../harness/packaged-app.ts"
import { candidateRegistryNpmArgs, writeRegistryNpmrc } from "../harness/scaffold-packaging.ts"
import { type Artifact, digest, group, verifyCorpus, verifyLock } from "./qualify.ts"

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, maxBuffer: 8 * 1024 * 1024 })
}
function revision() {
  if (git(".", "status", "--porcelain").length) throw new Error("Candidate checkout must be clean")
  return git(".", "rev-parse", "HEAD").toString().trim()
}
function read(path: string) {
  return JSON.parse(readFileSync(path, "utf8"))
}
function source(name: string) {
  return read(join("packages", name.replace("@b4run/", ""), "package.json"))
}
function dependencies(pkg: Record<string, Record<string, string>>) {
  return Object.entries({
    ...pkg.dependencies,
    ...pkg.optionalDependencies,
    ...pkg.peerDependencies,
  }).filter(([name]) => name.startsWith("@b4run/"))
}
function dependencyOrder() {
  const order: string[] = []
  const pending = new Set(group)
  while (pending.size) {
    const next = [...pending].find((name) =>
      dependencies(source(name)).every(([dep]) => order.includes(dep)),
    )
    if (!next) throw new Error("Unknown or cyclic package dependency")
    order.push(next)
    pending.delete(next)
  }
  return order
}
function tar(file: string, entry: string) {
  return execFileSync("tar", ["-xOzf", file, `package/${entry}`], { maxBuffer: 8 * 1024 * 1024 })
}
function inventory(dir: string) {
  const packs = join(dir, "packs")
  const version = source("@b4run/sdk").version
  const archives = new Map<string, string>()
  for (const name of readdirSync(packs).filter((file) => file.endsWith(".tgz"))) {
    const path = join(packs, name)
    const pkg = JSON.parse(tar(path, "package.json").toString())
    if (
      !group.includes(pkg.name) ||
      archives.has(pkg.name) ||
      pkg.version !== version ||
      source(pkg.name).version !== version ||
      dependencies(pkg).some(([dep, spec]) => !group.includes(dep) || spec !== version)
    )
      throw new Error(`Unexpected or mixed package ${name}`)
    archives.set(pkg.name, path)
  }
  const packages = group.map((name) => {
    const path = archives.get(name)
    if (!path) throw new Error(`Missing archive ${name}`)
    const bytes = readFileSync(path)
    return {
      name,
      version,
      sha256: digest(bytes),
      integrity: `sha512-${createHash("sha512").update(bytes).digest("base64")}`,
    }
  })
  const sdk = archives.get("@b4run/sdk")
  if (!sdk) throw new Error("Missing SDK")
  const fixture = (path: string) => digest(readFileSync(`test/agent-protocol/fixtures/${path}`))
  const schema = tar(sdk, "dist/agent-protocol.schema.json")
  const corpus = tar(sdk, "dist/agent-protocol.fixtures.json")
  const fixtures = JSON.parse(corpus.toString())
  verifyCorpus(fixtures)
  const library = JSON.parse(schema.toString())
  for (const asset of [fixtures, library]) {
    if (
      !isDeepStrictEqual(
        asset.manifest,
        read("test/agent-protocol/fixtures/upstream/manifest.json"),
      ) ||
      !isDeepStrictEqual(asset.corrections, read("test/agent-protocol/fixtures/corrections.json"))
    ) {
      throw new Error("Stale packed provenance")
    }
  }
  const definitions = library.$defs
  for (const [name, value] of Object.entries(AGENT_PROTOCOL_DEFINITIONS)) {
    if (!isDeepStrictEqual(definitions[name], value))
      throw new Error(`Stale packed definition ${name}`)
  }
  const contracts = {
    openapi: fixture("upstream/openapi.json"),
    cddl: fixture("upstream/protocol.cddl"),
    corrections: fixture("corrections.json"),
    schema: digest(schema),
    corpus: digest(corpus),
  }
  for (const [name, hash] of [
    ["schema", contracts.schema],
    ["fixtures", contracts.corpus],
  ]) {
    if (digest(readFileSync(`packages/sdk/dist/agent-protocol.${name}.json`)) !== hash)
      throw new Error(`Stale SDK ${name}`)
  }
  return { packages, contracts }
}
const projectPaths = { consumer: [""], basic: [""], navlog: ["server", "web"] }
function project(dir: string, kind: keyof typeof projectPaths, packages: Artifact["packages"]) {
  const root = join(dir, kind)
  const lock = readFileSync(join(root, "package-lock.json"))
  const entries = JSON.parse(lock.toString()).packages
  const required = new Set<string>()
  for (const path of projectPaths[kind]) {
    const pkg = read(join(root, path, "package.json"))
    const specs = { ...pkg.dependencies, ...pkg.devDependencies }
    for (const [name, spec] of Object.entries(specs)) {
      if (!name.startsWith("@b4run/") && name !== "create-b4-app") continue
      if (
        !group.includes(name) ||
        spec !== packages[0]?.version ||
        (entries[path].dependencies?.[name] ?? entries[path].devDependencies?.[name]) !== spec
      )
        throw new Error(`Unpinned ${kind} dependency ${name}`)
      required.add(name)
    }
  }
  const expected = kind === "consumer" ? group : ["@b4run/cli", "@b4run/sdk"]
  if (expected.some((name) => !required.has(name))) throw new Error(`Incomplete project ${kind}`)
  verifyLock(packages, entries, [...required])
  return digest(lock)
}

export async function collect(dir: string, app: string) {
  const before = revision()
  const parent = realpathSync(dirname(dir))
  for (const checkout of [".", app]) {
    const root = realpathSync(git(checkout, "rev-parse", "--show-toplevel").toString().trim())
    const rel = relative(root, parent)
    if (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`))
      throw new Error("Use a fresh directory outside both source trees")
  }
  // A clean checkout can still contain ignored output from another branch.
  // Resolve the build graph at the same revision we will pack.
  await runPackagedCommand({
    command: "pnpm",
    args: ["build"],
    cwd: process.cwd(),
    timeoutMs: 900000,
  })
  if (before !== revision()) throw new Error("Source changed during the candidate build")
  mkdirSync(dir, { mode: 0o700 })
  const packsDir = join(dir, "packs")
  mkdirSync(packsDir)
  const registry = await startLocalRegistry()
  try {
    await publishWorkspace(registry.url, { packsDir, order: dependencyOrder() })
    const { packages } = inventory(dir)
    const consumer = join(dir, "consumer")
    mkdirSync(consumer)
    writeFileSync(
      join(consumer, "package.json"),
      JSON.stringify({
        private: true,
        type: "module",
        dependencies: Object.fromEntries(packages.map((p) => [p.name, p.version])),
      }),
    )
    for (const kind of Object.keys(projectPaths) as (keyof typeof projectPaths)[]) {
      const cwd = join(dir, kind)
      if (kind !== "consumer")
        await runPackagedCommand({
          command: process.execPath,
          args: ["node_modules/create-b4-app/dist/bin.js", cwd, "--template", kind],
          cwd: consumer,
        })
      await writeRegistryNpmrc(cwd, registry.url)
      await runPackagedCommand({
        command: "npm",
        args: [
          "install",
          "--ignore-scripts",
          "--prefer-offline",
          "--no-audit",
          "--no-fund",
          "--cache",
          join(dir, "cache"),
          ...candidateRegistryNpmArgs(registry.url),
        ],
        cwd,
        timeoutMs: 300000,
      })
      project(dir, kind, packages)
      if (kind !== "consumer") {
        const args =
          kind === "basic"
            ? ["test"]
            : ["test", "--workspace", "server", "--", "test/config.test.ts"]
        const result = await runPackagedCommand({
          command: "npm",
          args,
          cwd,
          env: { B4_TELEMETRY_DISABLED: "1" },
          timeoutMs: 180000,
        })
        console.log(result.stdout)
      }
      console.log("Verified packed install", kind)
    }
    copyFileSync(new URL("./consumer.mjs", import.meta.url), join(consumer, "consumer.mjs"))
    await runPackagedCommand({ command: process.execPath, args: ["consumer.mjs"], cwd: consumer })
    console.log("Verified native frames, generic Message and Store round trip")
    if (before !== revision()) throw new Error("Source changed while packing")
  } finally {
    await registry.stop()
  }
}

export function observe(dir: string, app: string) {
  const b4run = revision()
  const b4app = git(app, "rev-parse", "origin/main").toString().trim()
  const fromApp = (path: string) => git(app, "show", `${b4app}:${path}`)
  const { packages, contracts } = inventory(dir)
  const lock = fromApp("Tests/B4Runtime/package-lock.json")
  const projects = {
    consumer: project(dir, "consumer", packages),
    basic: project(dir, "basic", packages),
    navlog: project(dir, "navlog", packages),
    b4app: digest(lock),
  }
  const artifact = { b4run, b4app, packages, contracts, projects }
  const blockers: string[] = []
  const base = "Tests/B4AdapterTests/Fixtures/agent-protocol/"
  const record = JSON.parse(fromApp(`${base}sdk-agent-protocol-artifact-manifest.json`).toString())
  const sdk = packages.find((p) => p.name === "@b4run/sdk")
  if (record.packSourceCommit !== b4run) blockers.push("b4app SDK source differs")
  if (record.tarballSha256 !== sdk?.sha256 || record.version !== sdk?.version)
    blockers.push("b4app SDK archive differs")
  for (const [name, hash] of [
    ["schema", contracts.schema],
    ["fixtures", contracts.corpus],
  ]) {
    if (digest(fromApp(`${base}agent-protocol.${name}.json`)) !== hash)
      blockers.push(`b4app ${name} differs`)
  }
  try {
    const required = ["@b4run/sdk", "@b4run/core", "@b4run/cli", "@b4run/langchain"]
    const pkg = JSON.parse(fromApp("Tests/B4Runtime/package.json").toString())
    const entries = JSON.parse(lock.toString()).packages
    for (const name of required)
      if (
        pkg.dependencies[name] !== sdk?.version ||
        entries[""].dependencies[name] !== sdk?.version
      )
        throw new Error(`Stale app dependency ${name}`)
    verifyLock(packages, entries, required)
  } catch (error) {
    blockers.push(`b4app runtime lock: ${String(error)}`)
  }
  return { artifact, blockers }
}
