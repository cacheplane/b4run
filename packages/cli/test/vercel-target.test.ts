import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, join, relative, win32 } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { build as buildBundle } from "esbuild"
import { afterEach, describe, expect, test } from "vitest"

import { runBuildCommand } from "../src/commands/build.js"
import { setVercelTargetCleanupFileOpsForTesting } from "../src/lib/build/targets/vercel.js"
import { VERCEL_RUNTIME_ROUTE_SRC } from "../src/lib/build/targets/vercel-compose.js"
import {
  RECOMMENDED_VERCEL_CONFIG,
  reconcileVercelConfig,
  setVercelConfigFileOpsForTesting,
} from "../src/lib/build/targets/vercel-config.js"
import {
  isVercelPathWithin,
  publishVercelOutput,
  VERCEL_BUILD_OUTPUT_CONFIG,
  VERCEL_FUNCTION_CONFIG,
  validateVercelOutput,
  writeVercelMetadata,
} from "../src/lib/build/targets/vercel-output.js"
import { CliError, type CommandIo } from "../src/lib/output.js"
import {
  edgeBindings,
  probeDocker,
  requireDockerFailure,
  startEdgeContainers,
} from "./helpers/hono-edge-fixture.js"

const tempDirs: string[] = []
const cliPackageRoot = join(dirname(fileURLToPath(import.meta.url)), "..")
const DATABASE_URL_SENTINEL = "postgres://build-secret.invalid/never-bundle-this"
const PROJECT_FILE_CONTENTS = '{ "projectId": "preserved-project" }\n'
const ENV_FILE_CONTENTS = "PRESERVE_ME=yes\n"
const EXPECTED_RECOMMENDED_VERCEL_CONFIG = {
  $schema: "https://openapi.vercel.sh/vercel.json",
  buildCommand: "node node_modules/@b4run/cli/dist/index.js build",
  fluid: true,
} as const
const EXPECTED_RECOMMENDED_VERCEL_CONFIG_JSON = `{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "buildCommand": "node node_modules/@b4run/cli/dist/index.js build",
  "fluid": true
}\n`
const docker = await probeDocker()
const requireDocker = process.env.B4_REQUIRE_DOCKER === "1"
const isolatedRoundTrip = docker.available || requireDocker ? test : test.skip

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { force: true, recursive: true })))
})

async function createOutputDir(): Promise<string> {
  const outputDir = await mkdtemp(join(tmpdir(), "b4-vercel-output-"))
  tempDirs.push(outputDir)
  return outputDir
}

async function createTargetFixture(files: Readonly<Record<string, string>> = {}): Promise<string> {
  const appRoot = await mkdtemp(join(tmpdir(), "b4-vercel-target-"))
  tempDirs.push(appRoot)
  const appFiles = {
    "b4.config.ts": 'export default { build: { targets: ["vercel"] } }\n',
    "package.json": `${JSON.stringify({
      type: "module",
      dependencies: {
        "@b4run/cli": "workspace:*",
        "@b4run/postgres-storage": "workspace:*",
        "@neondatabase/serverless": "^1.1.0",
        hono: "^4.12.28",
      },
      name: "vercel-fixture",
    })}\n`,
    "src/app/probe/index.ts":
      'export async function workflow() { return { message: "deterministic" } }\n',
    ...files,
  }

  await Promise.all(
    Object.entries(appFiles).map(async ([relativePath, source]) => {
      const filePath = join(appRoot, relativePath)
      await mkdir(dirname(filePath), { recursive: true })
      await writeFile(filePath, source, "utf8")
    }),
  )
  await linkTargetFixtureDependencies(appRoot)
  return appRoot
}

async function createComposedTargetFixture(
  files: Readonly<Record<string, string>> = {},
): Promise<string> {
  return createTargetFixture({
    "b4.config.ts": `export default {
  build: {
    targets: ["vercel"],
    vercel: {
      static: { dir: "web/dist", spaFallback: "index.html" },
      functions: {
        api: { entry: "src/api.ts", maxDuration: 30, supportsResponseStreaming: true },
      },
      routes: [{ src: "/api/(.*)", dest: "/api" }],
    },
  },
}
`,
    "src/api.ts":
      'export default function handler(_request: unknown, response: { end(body: string): void }) {\n  response.end("composed-api-marker")\n}\n',
    "web/dist/assets/app.js": "console.log('app')\n",
    "web/dist/index.html": "<!doctype html><title>spa</title>\n",
    ...files,
  })
}

function relativeFromCwd(path: string): string {
  return relative(process.cwd(), path)
}

async function linkTargetFixtureDependencies(appRoot: string): Promise<void> {
  const dependencies = {
    "@b4run/cli": cliPackageRoot,
    "@b4run/postgres-storage": join(cliPackageRoot, "..", "postgres-storage"),
    "@neondatabase/serverless": join(cliPackageRoot, "node_modules", "@neondatabase", "serverless"),
    hono: join(cliPackageRoot, "node_modules", "hono"),
  } as const

  await Promise.all(
    Object.entries(dependencies).map(async ([specifier, target]) => {
      const dependencyPath = join(appRoot, "node_modules", specifier)
      await mkdir(dirname(dependencyPath), { recursive: true })
      await symlink(target, dependencyPath, "junction")
    }),
  )
}

async function linkPgTargetFixtureDependency(appRoot: string): Promise<void> {
  await symlink(
    join(cliPackageRoot, "node_modules", "pg"),
    join(appRoot, "node_modules", "pg"),
    "junction",
  )
}

async function runTargetBuild(
  appRoot: string,
  options: { readonly outDir?: string } = {},
): Promise<{ stderr: string[]; stdout: string[] }> {
  const stdout: string[] = []
  const stderr: string[] = []
  await runBuildCommand(
    { clean: true, cwd: appRoot, ...options },
    {
      stderr: (message) => stderr.push(message),
      stdout: (message) => stdout.push(message),
    },
  )
  return { stderr, stdout }
}

async function listTree(root: string): Promise<string[]> {
  const paths: string[] = []
  async function visit(directory: string, prefix = ""): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const relativePath = prefix ? join(prefix, entry.name) : entry.name
      if (entry.isDirectory()) await visit(join(directory, entry.name), relativePath)
      else paths.push(relativePath)
    }
  }
  await visit(root)
  return paths.sort()
}

async function createPublicationFixture(): Promise<{
  outputDir: string
  stagedOutput: string
  vercelDir: string
}> {
  const appRoot = await mkdtemp(join(tmpdir(), "b4-vercel-publish-"))
  tempDirs.push(appRoot)
  const vercelDir = join(appRoot, ".vercel")
  const outputDir = join(vercelDir, "output")
  const stagedOutput = join(vercelDir, ".b4-vercel-invocation", "output")
  await validOutput(stagedOutput)
  await seedUnrelatedVercelFiles(vercelDir)
  return { outputDir, stagedOutput, vercelDir }
}

async function seedUnrelatedVercelFiles(vercelDir: string): Promise<void> {
  await mkdir(vercelDir, { recursive: true })
  await Promise.all([
    writeFile(join(vercelDir, "project.json"), PROJECT_FILE_CONTENTS),
    writeFile(join(vercelDir, ".env.preview.local"), ENV_FILE_CONTENTS),
  ])
}

async function expectUnrelatedVercelFilesPreserved(vercelDir: string): Promise<void> {
  await expect(readFile(join(vercelDir, "project.json"), "utf8")).resolves.toBe(
    PROJECT_FILE_CONTENTS,
  )
  await expect(readFile(join(vercelDir, ".env.preview.local"), "utf8")).resolves.toBe(
    ENV_FILE_CONTENTS,
  )
}

function isBackupPath(path: string): boolean {
  return path.includes(".b4-vercel-output-backup-")
}

async function createVercelConfigDirs(): Promise<{
  appRoot: string
  buildDir: string
}> {
  const appRoot = await mkdtemp(join(tmpdir(), "b4-vercel-app-"))
  const buildDir = await mkdtemp(join(tmpdir(), "b4-vercel-build-"))
  tempDirs.push(appRoot, buildDir)
  return { appRoot, buildDir }
}

function collectIo(): { io: CommandIo; stderr: string[] } {
  const stderr: string[] = []
  return {
    io: { stderr: (message) => stderr.push(message), stdout: () => {} },
    stderr,
  }
}

function recommendedVercelConfig(): string {
  return EXPECTED_RECOMMENDED_VERCEL_CONFIG_JSON
}

function restoreProperty(
  target: object,
  key: PropertyKey,
  descriptor: PropertyDescriptor | undefined,
): void {
  if (descriptor) {
    Object.defineProperty(target, key, descriptor)
  } else {
    Reflect.deleteProperty(target, key)
  }
}

function filesystemError(code: string): NodeJS.ErrnoException {
  const error = new Error(`injected ${code}`) as NodeJS.ErrnoException
  error.code = code
  return error
}

function createBarrier(): { promise: Promise<void>; release: () => void } {
  let release!: () => void
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

function functionDir(outputDir: string): string {
  return join(outputDir, "functions", "b4.func")
}

function functionConfigPath(outputDir: string): string {
  return join(functionDir(outputDir), ".vc-config.json")
}

function entryPath(outputDir: string): string {
  return join(functionDir(outputDir), "index.mjs")
}

async function validOutput(outputDir: string): Promise<void> {
  await writeVercelMetadata(outputDir)
  await writeFile(entryPath(outputDir), 'import "node:fs"\nexport default {}\n', "utf8")
}

/** A tree the composed target would publish: static SPA, runtime `b4`, extra `api`, user route. */
async function composedOutput(outputDir: string): Promise<void> {
  await writeVercelMetadata(outputDir, {
    functionName: "b4",
    routes: [
      { dest: "/api", src: "/api/(.*)" },
      { handle: "filesystem" },
      { dest: "/b4", src: VERCEL_RUNTIME_ROUTE_SRC },
      { dest: "/index.html", src: "/(.*)" },
    ],
  })
  await writeFile(
    join(outputDir, "functions", "b4.func", "index.mjs"),
    'import "node:fs"\nexport default {}\n',
    "utf8",
  )
  const apiDir = join(outputDir, "functions", "api.func")
  await mkdir(apiDir, { recursive: true })
  await writeFile(
    join(apiDir, ".vc-config.json"),
    JSON.stringify({
      handler: "index.mjs",
      launcherType: "Nodejs",
      maxDuration: 30,
      runtime: "nodejs24.x",
      supportsResponseStreaming: true,
    }),
  )
  await writeFile(join(apiDir, "index.mjs"), "export default {}\n", "utf8")
  await mkdir(join(outputDir, "static"), { recursive: true })
  await writeFile(join(outputDir, "static", "index.html"), "<!doctype html>\n", "utf8")
}

const ISOLATED_IMPORT_PROBE = `import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"

if (process.versions.node.split(".")[0] !== "24") {
  throw new Error(\`expected Node 24, received \${process.versions.node}\`)
}

const entry = resolve(process.cwd(), "index.mjs")
const outsideSentinel = resolve(process.cwd(), "..", "outside-sentinel.txt")
let parentReadBlocked = false
try {
  await readFile(outsideSentinel, "utf8")
} catch (error) {
  if (error?.code !== "ERR_ACCESS_DENIED") throw error
  parentReadBlocked = true
}
if (!parentReadBlocked) throw new Error("expected reads above b4.func to be denied")

const module = await import(pathToFileURL(entry).href)
if (typeof module.default?.fetch !== "function") {
  throw new Error("expected a default Web Fetch API handler")
}

console.log(JSON.stringify({
  cwd: process.cwd(),
  node: process.versions.node,
  parentReadBlocked,
}))
`

const ISOLATED_PG_IMPORT_PROBE = `import { resolve } from "node:path"
import { pathToFileURL } from "node:url"

if (process.versions.node.split(".")[0] !== "24") {
  throw new Error(\`expected Node 24, received \${process.versions.node}\`)
}

const entry = resolve(process.cwd(), "index.mjs")
const module = await import(pathToFileURL(entry).href)
if (typeof module.default?.fetch !== "function") {
  throw new Error("expected a default Web Fetch API handler")
}

const evidence = globalThis.__b4VercelPgEvidence
if (
  evidence?.nativeAbsent !== true ||
  evidence?.poolInstance !== true ||
  evidence?.poolName !== "BoundPool"
) {
  throw new Error(\`unexpected pg bundle evidence: \${JSON.stringify(evidence)}\`)
}

console.log(JSON.stringify({
  defaultFetch: true,
  nativeAbsent: evidence.nativeAbsent,
  node: process.versions.node,
  poolInstance: evidence.poolInstance,
  poolName: evidence.poolName,
}))
`

const ISOLATED_FORCED_PG_NATIVE_PROBE = `import { resolve } from "node:path"
import { pathToFileURL } from "node:url"

const entry = resolve(process.cwd(), "index.mjs")
try {
  await import(pathToFileURL(entry).href)
  console.error(JSON.stringify({ code: "NO_ERROR", event: "forced-native-import" }))
  process.exitCode = 88
} catch (error) {
  const code =
    typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
      ? error.code
      : "INVALID"
  console.error(JSON.stringify({ code, event: "forced-native-import" }))
  process.exitCode = code === "MODULE_NOT_FOUND" ? 86 : 87
}
`

const ISOLATED_STREAM_PROBE = `import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"

if (process.versions.node.split(".")[0] !== "24") {
  throw new Error(\`expected Node 24, received \${process.versions.node}\`)
}

const outsideSentinel = resolve(process.cwd(), "..", "outside-sentinel.txt")
let parentReadBlocked = false
try {
  await readFile(outsideSentinel, "utf8")
} catch (error) {
  if (error?.code !== "ERR_ACCESS_DENIED") throw error
  parentReadBlocked = true
}
if (!parentReadBlocked) throw new Error("expected reads above b4.func to be denied")

const entry = resolve(process.cwd(), "index.mjs")
const module = await import(pathToFileURL(entry).href)
const handler = module.default
if (typeof handler?.fetch !== "function") {
  throw new Error("expected a default Web Fetch API handler")
}

const post = (path, body, headers = {}) => handler.fetch(new Request(\`http://localhost\${path}\`, {
  body: JSON.stringify(body),
  headers: { "content-type": "application/json", ...headers },
  method: "POST",
}))

const createResponse = await post("/agents/search", {})
if(createResponse.status!==200 || !(await createResponse.json()).some(a=>a.agent_id==="/probe#workflow"))
  throw new Error("Expected the bundled workflow to be discoverable")
// This generated function has per-request Postgres stores, without a durable
// execution provider. Test its intentional 503 outside the zero-5xx preview.
const search = await post("/runs/search", {})
if (search.status !== 503 || (await search.json()).code !== "storage_unavailable")
  throw new Error("Expected durable Run search to refuse missing runtime storage")
const threadId=crypto.randomUUID()
const streamResponse=await post("/agui/"+encodeURIComponent("/probe#workflow"),{
  threadId,runId:crypto.randomUUID(),messages:[{id:"m1",role:"user",content:"probe"}],
  tools:[],context:[],state:{},forwardedProps:{},
},{accept:"text/event-stream"})
if (streamResponse.status !== 200) {
  throw new Error(\`POST /agui failed with \${streamResponse.status}: \${await streamResponse.text()}\`)
}
if (!streamResponse.headers.get("content-type")?.startsWith("text/event-stream")) {
  throw new Error(\`expected an SSE response, received \${streamResponse.headers.get("content-type")}\`)
}
const reader = streamResponse.body?.getReader()
if (!reader) throw new Error("expected /agui to expose a ReadableStream")

const decoder = new TextDecoder()
let chunks = 0
let sawEof = false
let sse = ""
const streamDeadline = Date.now() + 60_000
const readWithTimeout = async () => {
  const remaining = streamDeadline - Date.now()
  if (remaining <= 0) throw new Error("timed out waiting for AG-UI EOF")
  let timer
  try {
    return await Promise.race([
      reader.read(),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("timed out reading AG-UI")),
          Math.min(30_000, remaining),
        )
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
for (;;) {
  const result = await readWithTimeout()
  if (result.done) {
    sawEof = true
    sse += decoder.decode()
    break
  }
  chunks += 1
  sse += decoder.decode(result.value, { stream: true })
}
if (chunks === 0) throw new Error("expected at least one streamed body chunk")
if (!sawEof) throw new Error("expected terminal EOF from the stream reader")

const frames=sse.split(/\\r?\\n/).filter(line=>line.startsWith("data:")).map(line=>JSON.parse(line.slice(5)))
const terminal=frames.at(-1)
if(frames[0]?.type!=="RUN_STARTED" || terminal?.type!=="RUN_FINISHED" ||
   terminal.outcome?.type!=="success" || terminal.result?.message!=="deterministic"){
  throw new Error("The emitted AG-UI response did not report the expected workflow result")
}

const subsequentResponse = await handler.fetch(
  new Request("http://localhost/threads/"+threadId,{headers:{"B4-Native-Thread-Id":threadId}}),
)
if (subsequentResponse.status !== 200) {
  throw new Error(
    \`subsequent GET /threads/:id failed with \${subsequentResponse.status}: \${await subsequentResponse.text()}\`,
  )
}
const persistedThread = await subsequentResponse.json()
if (
  persistedThread.thread_id !== threadId ||
  persistedThread.status !== "idle" ||
  !Array.isArray(persistedThread.values?.agui?.events)
) {
  throw new Error(\`expected the streamed thread to remain idle and readable: \${JSON.stringify(persistedThread)}\`)
}

console.log(JSON.stringify({
  chunks,
  createStatus: createResponse.status,
  eof: sawEof,
  parentReadBlocked,
  streamStatus: streamResponse.status,
  subsequentStatus: subsequentResponse.status,
}))
`

async function copyFunctionOutsideApp(appRoot: string): Promise<string> {
  const isolatedRoot = await realpath(await mkdtemp(join(tmpdir(), "b4-vercel-isolated-")))
  tempDirs.push(isolatedRoot)
  const copiedFunctionDir = join(isolatedRoot, "b4.func")
  await cp(functionDir(join(appRoot, ".vercel", "output")), copiedFunctionDir, {
    recursive: true,
  })
  await writeFile(join(isolatedRoot, "outside-sentinel.txt"), "must stay unreadable\n", "utf8")
  await rm(appRoot, { force: true, recursive: true })
  return copiedFunctionDir
}

async function runIsolatedNode(
  copiedFunctionDir: string,
  source: string,
  env: Readonly<Record<string, string>> = {},
): Promise<{ stderr: string; stdout: string }> {
  return await promisify(execFile)(
    process.execPath,
    [
      "--permission",
      `--allow-fs-read=${copiedFunctionDir}`,
      "--input-type=module",
      "--eval",
      source,
    ],
    {
      cwd: copiedFunctionDir,
      env: { ...env },
      maxBuffer: 16 * 1024 * 1024,
      timeout: 120_000,
    },
  )
}

describe("complete Vercel target", () => {
  test("executes as a self-contained function after only b4.func is copied", async () => {
    const appRoot = await createTargetFixture()
    await runTargetBuild(appRoot)

    const copiedFunctionDir = await copyFunctionOutsideApp(appRoot)
    expect(existsSync(appRoot)).toBe(false)
    expect(await listTree(copiedFunctionDir)).toEqual([".vc-config.json", "index.mjs"])

    const { stderr, stdout } = await runIsolatedNode(copiedFunctionDir, ISOLATED_IMPORT_PROBE)

    expect(stderr).toBe("")
    expect(JSON.parse(stdout.trim())).toMatchObject({
      cwd: copiedFunctionDir,
      node: expect.stringMatching(/^24\./),
      parentReadBlocked: true,
    })
  }, 180_000)

  test("uses the ws JavaScript fallback inside an isolated function", async () => {
    const appRoot = await createTargetFixture({
      "src/app/probe/index.ts": `import { Sender } from "ws"
const frame = Sender.frame(Buffer.alloc(64, 5), {
  fin: true, opcode: 2, mask: true, readOnly: true, generateMask: mask => mask.fill(1),
})
globalThis.__masked = Buffer.concat(frame).subarray(6).equals(Buffer.alloc(64, 4))
export async function workflow() { return {} }
`,
    })
    await symlink(
      join(cliPackageRoot, "node_modules", "ws"),
      join(appRoot, "node_modules", "ws"),
      "junction",
    )
    await runTargetBuild(appRoot)
    const { stdout } = await runIsolatedNode(
      await copyFunctionOutsideApp(appRoot),
      'await import("./index.mjs"); console.log(globalThis.__masked)',
    )
    expect(stdout.trim()).toBe("true")
  }, 180_000)

  test("bundles a route's skill bodies into the function", async () => {
    const appRoot = await createTargetFixture({
      // The fixture's only default route is `probe`; the skill needs a route of
      // its own to hang off, so this adds one.
      // A plain workflow, not an agent, because this fixture links no
      // `@b4run/sdk`: this case proves esbuild inlining and namespace keying,
      // not that an agent consumes the skill (hono equivalence covers that).
      "src/app/chat/index.ts": 'export async function workflow() { return { message: "chat" } }\n',
      "src/app/chat/skills/research/SKILL.md": "---\ndescription: Research.\n---\n\nDo research.\n",
    })

    await runTargetBuild(appRoot)

    // esbuild inlines the manifest into the single function file, so the skill
    // body must be inside it — and keyed by the namespace, not the build path.
    const bundled = await readFile(
      join(appRoot, ".vercel", "output", "functions", "b4.func", "index.mjs"),
      "utf8",
    )
    expect(bundled).toContain("Do research.")
    expect(bundled).toContain("/src/app/chat/skills/research/SKILL.md")
    expect(bundled).not.toContain(appRoot)
  }, 180_000)

  describe("Vercel CommonJS Node compatibility", () => {
    test("bundles a real pg Pool without changing absent pg.native semantics", async () => {
      const pgManifest = JSON.parse(
        await readFile(join(cliPackageRoot, "node_modules", "pg", "package.json"), "utf8"),
      ) as { version?: unknown }
      expect(pgManifest.version).toBe("8.22.0")

      const appRoot = await createTargetFixture({
        "package.json": `${JSON.stringify({
          dependencies: {
            "@b4run/cli": "workspace:*",
            "@b4run/postgres-storage": "workspace:*",
            "@neondatabase/serverless": "^1.1.0",
            hono: "^4.12.28",
            pg: "8.22.0",
          },
          name: "vercel-pg-fixture",
          type: "module",
        })}\n`,
        "src/app/probe/index.ts": `import pg from "pg"

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 10_000,
  idleTimeoutMillis: 30_000,
  max: 2,
})
pool.on("error", () => {})

Object.assign(globalThis, {
  __b4VercelPgEvidence: {
    nativeAbsent: pg.native === null,
    poolInstance: pool instanceof pg.Pool,
    poolName: pool.constructor.name,
  },
})

export async function workflow() {
  return { message: "pg bundle loaded" }
}
`,
      })
      await linkPgTargetFixtureDependency(appRoot)

      await runTargetBuild(appRoot)
      await expect(
        validateVercelOutput(join(appRoot, ".vercel", "output")),
      ).resolves.toBeUndefined()

      const copiedFunctionDir = await copyFunctionOutsideApp(appRoot)
      const { stderr, stdout } = await runIsolatedNode(copiedFunctionDir, ISOLATED_PG_IMPORT_PROBE)
      expect(stderr).toBe("")
      expect(JSON.parse(stdout.trim())).toEqual({
        defaultFetch: true,
        nativeAbsent: true,
        node: expect.stringMatching(/^24\./),
        poolInstance: true,
        poolName: "BoundPool",
      })

      await expect(
        runIsolatedNode(copiedFunctionDir, ISOLATED_FORCED_PG_NATIVE_PROBE, {
          NODE_PG_FORCE_NATIVE: "1",
        }),
      ).rejects.toMatchObject({
        code: 86,
        stderr: '{"code":"MODULE_NOT_FOUND","event":"forced-native-import"}\n',
        stdout: "",
      })
    }, 180_000)

    test.each([
      {
        files: {
          "src/app/probe/index.ts": `const dependency = "node:fs"
export async function workflow() {
  return { loaded: typeof require(dependency).readFile === "function" }
}
`,
        },
        name: "nonliteral require",
        pattern: /nonliteral dynamic|runtime dependency|<runtime>/i,
      },
      {
        files: {
          "src/app/probe/index.ts": `export async function workflow() {
  try { return require("bufferutil") } catch { return {} }
}
`,
        },
        name: "direct optional bufferutil require",
        pattern: /bufferutil|nonliteral dynamic|runtime dependency|<runtime>/i,
      },
      {
        files: {
          "src/app/probe/index.ts": `export async function workflow() {
  return require("pg-native")
}
`,
        },
        name: "direct pg-native require",
        pattern: /pg-native/i,
      },
      {
        files: {
          "src/app/probe/index.ts": `export async function workflow() {
  return await import("pg-native")
}
`,
        },
        name: "direct pg-native import",
        pattern: /pg-native/i,
      },
      {
        files: {
          "spoof/node_modules/pg/lib/native/client.js": 'module.exports = require("pg-native")\n',
          "spoof/node_modules/pg/package.json": `${JSON.stringify({
            name: "not-pg",
            peerDependencies: { "pg-native": ">=3.0.1" },
            peerDependenciesMeta: { "pg-native": { optional: true } },
          })}\n`,
          "src/app/probe/index.ts": `export async function workflow() {
  return await import("../../../spoof/node_modules/pg/lib/native/client.js")
}
`,
        },
        name: "pg-native wrong-package spoof importer",
        pattern: /pg-native/i,
      },
      {
        files: {
          "spoof/node_modules/pg/lib/native/client.js": 'module.exports = require("pg-native")\n',
          "spoof/node_modules/pg/package.json": `${JSON.stringify({
            name: "pg",
            peerDependencies: { "pg-native": ">=3.0.1" },
          })}\n`,
          "src/app/probe/index.ts": `export async function workflow() {
  return await import("../../../spoof/node_modules/pg/lib/native/client.js")
}
`,
        },
        name: "pg-native required-peer spoof importer",
        pattern: /pg-native/i,
      },
      {
        files: {
          "src/app/probe/index.ts": `export async function workflow() {
  return require("module")
}
`,
        },
        name: "bare module runtime loader",
        pattern: /nonliteral dynamic|runtime loader|runtime dependency|<runtime>|module/i,
      },
      {
        files: {
          "src/app/probe/index.ts": `export async function workflow() {
  return require("node:module")
}
`,
        },
        name: "node:module runtime loader",
        pattern: /nonliteral dynamic|runtime loader|runtime dependency|<runtime>|node:module/i,
      },
    ])("rejects $name from application code", async ({ files, pattern }) => {
      const appRoot = await createTargetFixture(files)
      await expect(runTargetBuild(appRoot)).rejects.toThrow(pattern)
    })
  })

  isolatedRoundTrip(
    "streams Agent Protocol requests through the isolated copied function",
    async () => {
      if (!docker.available) throw requireDockerFailure(docker)
      const containers = await startEdgeContainers()
      try {
        const appRoot = await createTargetFixture()
        await runTargetBuild(appRoot)
        const copiedFunctionDir = await copyFunctionOutsideApp(appRoot)

        const { stderr, stdout } = await runIsolatedNode(
          copiedFunctionDir,
          ISOLATED_STREAM_PROBE,
          edgeBindings(containers, {}),
        )
        const receipt = JSON.parse(stdout.trim().split("\n").at(-1) ?? "") as {
          chunks?: number
        }

        expect(stderr).toBe("")
        expect(receipt).toMatchObject({
          createStatus: 200,
          eof: true,
          parentReadBlocked: true,
          streamStatus: 200,
          subsequentStatus: 200,
        })
        expect(receipt.chunks).toBeGreaterThan(0)
      } finally {
        await containers.stop()
      }
    },
    300_000,
  )

  isolatedRoundTrip(
    "streams Agent Protocol requests against plain Postgres with no WebSocket proxy",
    async () => {
      // cacheplane/b4run#690: the bundle used to be untestable locally without
      // a wsproxy in front of Postgres, because `@neondatabase/serverless`
      // cannot speak TCP. The DATABASE_URL here is the host-mapped container
      // address — not a Neon host — and no B4_PG_WS_PROXY is set, so the
      // emitted factory must open a pooled `pg` connection straight to it.
      if (!docker.available) throw requireDockerFailure(docker)
      const containers = await startEdgeContainers()
      try {
        const appRoot = await createTargetFixture()
        await runTargetBuild(appRoot)
        const copiedFunctionDir = await copyFunctionOutsideApp(appRoot)

        const { stderr, stdout } = await runIsolatedNode(copiedFunctionDir, ISOLATED_STREAM_PROBE, {
          DATABASE_URL: containers.postgres.getConnectionUri(),
        })
        const receipt = JSON.parse(stdout.trim().split("\n").at(-1) ?? "") as {
          chunks?: number
        }

        expect(stderr).toBe("")
        expect(receipt).toMatchObject({
          createStatus: 200,
          eof: true,
          parentReadBlocked: true,
          streamStatus: 200,
          subsequentStatus: 200,
        })
        expect(receipt.chunks).toBeGreaterThan(0)
        // The pg path really reached this database: the run left its thread behind.
        expect(containers.log()).toContain("b4_threads")
      } finally {
        await containers.stop()
      }
    },
    300_000,
  )

  test("publishes the exact final tree and reports only final artifacts", async () => {
    const appRoot = await createTargetFixture()
    const priorDatabaseUrl = process.env.DATABASE_URL
    process.env.DATABASE_URL = DATABASE_URL_SENTINEL

    let stdout: string[]
    let stderr: string[]
    try {
      ;({ stderr, stdout } = await runTargetBuild(appRoot))
    } finally {
      if (priorDatabaseUrl === undefined) delete process.env.DATABASE_URL
      else process.env.DATABASE_URL = priorDatabaseUrl
    }

    const outputDir = join(appRoot, ".vercel", "output")
    expect(stderr.join("")).toBe("")
    expect(await listTree(outputDir)).toEqual([
      "config.json",
      join("functions", "b4.func", ".vc-config.json"),
      join("functions", "b4.func", "index.mjs"),
    ])
    const report = stdout.join("")
    for (const finalPath of [
      join(".vercel", "output", "config.json"),
      join(".vercel", "output", "functions", "b4.func", ".vc-config.json"),
      join(".vercel", "output", "functions", "b4.func", "index.mjs"),
      "vercel.json",
    ]) {
      expect(report).toContain(finalPath)
    }
    expect(report).not.toContain(".b4-vercel-")
    expect(report).not.toContain("output-backup")
    expect(existsSync(join(appRoot, "wrangler.toml"))).toBe(false)

    const bundle = await readFile(entryPath(outputDir), "utf8")
    expect(bundle).not.toContain(appRoot)
    expect(bundle).not.toContain(DATABASE_URL_SENTINEL)
  })

  test("writes build.vercel.maxDuration onto the runtime function", async () => {
    const appRoot = await createComposedTargetFixture({
      "b4.config.ts": `export default {
  build: {
    targets: ["vercel"],
    vercel: {
      maxDuration: 300,
      static: { dir: "web/dist", spaFallback: "index.html" },
    },
  },
}
`,
    })

    await runTargetBuild(appRoot)

    const outputDir = join(appRoot, ".vercel", "output")
    await expect(readFile(functionConfigPath(outputDir), "utf8")).resolves.toBe(
      '{\n  "handler": "index.mjs",\n  "launcherType": "Nodejs",\n  "runtime": "nodejs24.x",\n  "supportsResponseStreaming": true,\n  "maxDuration": 300\n}\n',
    )
    await expect(
      validateVercelOutput(outputDir, { functionName: "b4", maxDuration: 300 }),
    ).resolves.toBeUndefined()
    // The published duration is checked against the configured one, so a tree
    // built with a duration does not validate as one built without.
    await expect(validateVercelOutput(outputDir, { functionName: "b4" })).rejects.toThrow(
      /maxDuration/,
    )
  })

  test("composes static assets, an extra function, and user routes into one published tree", async () => {
    const appRoot = await createComposedTargetFixture()

    const { stdout } = await runTargetBuild(appRoot)

    const outputDir = join(appRoot, ".vercel", "output")
    expect(await listTree(outputDir)).toEqual([
      "config.json",
      join("functions", "api.func", ".vc-config.json"),
      join("functions", "api.func", "index.mjs"),
      join("functions", "b4.func", ".vc-config.json"),
      join("functions", "b4.func", "index.mjs"),
      join("static", "assets", "app.js"),
      join("static", "index.html"),
    ])
    expect(JSON.parse(await readFile(join(outputDir, "config.json"), "utf8"))).toEqual({
      routes: [
        { dest: "/api", src: "/api/(.*)" },
        { handle: "filesystem" },
        { dest: "/b4", src: VERCEL_RUNTIME_ROUTE_SRC },
        { dest: "/index.html", src: "/(.*)" },
      ],
      version: 3,
    })
    await expect(
      readFile(join(outputDir, "functions", "api.func", ".vc-config.json"), "utf8"),
    ).resolves.toBe(
      '{\n  "handler": "index.mjs",\n  "launcherType": "Nodejs",\n  "runtime": "nodejs24.x",\n  "maxDuration": 30,\n  "supportsResponseStreaming": true\n}\n',
    )
    await expect(readFile(join(outputDir, "static", "index.html"), "utf8")).resolves.toBe(
      "<!doctype html><title>spa</title>\n",
    )
    expect(await readFile(join(outputDir, "functions", "api.func", "index.mjs"), "utf8")).toContain(
      "composed-api-marker",
    )
    await expect(validateVercelOutput(outputDir, { functionName: "b4" })).resolves.toBeUndefined()
    expect(stdout.filter((line) => line.includes("wrote ")).map((line) => line.trimEnd())).toEqual([
      `  wrote ${relativeFromCwd(join(outputDir, "config.json"))}`,
      `  wrote ${relativeFromCwd(join(outputDir, "functions", "b4.func", ".vc-config.json"))}`,
      `  wrote ${relativeFromCwd(join(outputDir, "functions", "b4.func", "index.mjs"))}`,
      `  wrote ${relativeFromCwd(join(outputDir, "static"))}`,
      `  wrote ${relativeFromCwd(join(outputDir, "functions", "api.func", ".vc-config.json"))}`,
      `  wrote ${relativeFromCwd(join(outputDir, "functions", "api.func", "index.mjs"))}`,
      `  wrote ${relativeFromCwd(join(appRoot, "vercel.json"))}`,
    ])
  })

  test("an explicit functionName renames the bare runtime function", async () => {
    const appRoot = await createTargetFixture({
      "b4.config.ts":
        'export default { build: { targets: ["vercel"], vercel: { functionName: "agent" } } }\n',
    })

    await runTargetBuild(appRoot)

    const outputDir = join(appRoot, ".vercel", "output")
    expect(await listTree(outputDir)).toEqual([
      "config.json",
      join("functions", "agent.func", ".vc-config.json"),
      join("functions", "agent.func", "index.mjs"),
    ])
    expect(JSON.parse(await readFile(join(outputDir, "config.json"), "utf8"))).toEqual({
      routes: [{ dest: "/agent", src: "/(.*)" }],
      version: 3,
    })
    await expect(
      validateVercelOutput(outputDir, { functionName: "agent" }),
    ).resolves.toBeUndefined()
  })

  test.each([
    {
      config: '{ functionName: "index", static: { dir: "web/dist" } }',
      expected: "build.vercel.functionName",
      name: "the index function beside static assets",
    },
    {
      config: '{ static: { dir: "web/missing" } }',
      expected: `build.vercel.static.dir ${join("web", "missing")}`,
      name: "a missing static directory",
    },
    {
      config: '{ static: { dir: "web/dist", spaFallback: "app.html" } }',
      expected: `build.vercel.static.spaFallback ${join("web", "dist", "app.html")}`,
      name: "a missing SPA fallback document",
    },
    {
      config: '{ functions: { api: { entry: "src/missing.ts" } } }',
      expected: `build.vercel.functions.api.entry ${join("src", "missing.ts")}`,
      name: "a missing function entry",
    },
  ])("rejects $name before creating .vercel", async ({ config, expected }) => {
    const appRoot = await createComposedTargetFixture({
      "b4.config.ts": `export default { build: { targets: ["vercel"], vercel: ${config} } }\n`,
    })

    const error = await runTargetBuild(appRoot).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(CliError)
    expect(String(error)).toContain(expected)
    expect(existsSync(join(appRoot, ".vercel"))).toBe(false)
  })

  test("an extra function that cannot bundle names the function and preserves prior output", async () => {
    const appRoot = await createComposedTargetFixture()
    await runTargetBuild(appRoot)
    const outputDir = join(appRoot, ".vercel", "output")
    const before = await listTree(outputDir)
    await writeFile(join(appRoot, "src", "api.ts"), 'import "missing-package"\nexport default {}\n')

    const error = await runTargetBuild(appRoot).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(CliError)
    expect(String(error)).toContain('Could not bundle the Vercel function "api"')
    expect(String(error)).toContain(join("src", "api.ts"))
    expect(await listTree(outputDir)).toEqual(before)
    expect(await listTree(join(appRoot, ".vercel"))).toEqual(before.map((p) => join("output", p)))
  })

  test("preflights forbidden edge capabilities before creating .vercel", async () => {
    const appRoot = await createTargetFixture({
      "b4.config.ts": `export default {
  build: { targets: ["vercel"] },
  sandbox: { provider: { name: "docker" } },
}
`,
    })

    await expect(runTargetBuild(appRoot)).rejects.toThrow(/"vercel".*sandbox/is)
    expect(existsSync(join(appRoot, ".vercel"))).toBe(false)
  })

  test("bundle resolution failure preserves prior output and unrelated Vercel files", async () => {
    const appRoot = await createTargetFixture({
      "src/app/probe/index.ts": `export async function workflow() {
  await import("missing-vercel-runtime-package")
  return { ok: true }
}
`,
    })
    const vercelDir = join(appRoot, ".vercel")
    const outputDir = join(vercelDir, "output")
    const priorEntry = "prior output bytes\n"
    const project = '{ "projectId": "project-1" }\n'
    const environment = "PRESERVE_ME=yes\n"
    await mkdir(outputDir, { recursive: true })
    await writeFile(join(outputDir, "prior.txt"), priorEntry)
    await writeFile(join(vercelDir, "project.json"), project)
    await writeFile(join(vercelDir, ".env.preview.local"), environment)

    await expect(runTargetBuild(appRoot)).rejects.toThrow(
      /missing-vercel-runtime-package.*function directory/is,
    )

    expect(await listTree(outputDir)).toEqual(["prior.txt"])
    await expect(readFile(join(outputDir, "prior.txt"), "utf8")).resolves.toBe(priorEntry)
    await expect(readFile(join(vercelDir, "project.json"), "utf8")).resolves.toBe(project)
    await expect(readFile(join(vercelDir, ".env.preview.local"), "utf8")).resolves.toBe(environment)
    expect((await readdir(vercelDir)).some((name) => name.startsWith(".b4-vercel-"))).toBe(false)
  })

  test("invalid root config after staged validation preserves prior output and cleans staging", async () => {
    const appRoot = await createTargetFixture({
      "vercel.json": '{ "fluid": false }\n',
    })
    const vercelDir = join(appRoot, ".vercel")
    const outputDir = join(vercelDir, "output")
    const priorEntry = "prior output before config failure\n"
    await mkdir(outputDir, { recursive: true })
    await writeFile(join(outputDir, "prior.txt"), priorEntry)

    await expect(runTargetBuild(appRoot)).rejects.toThrow(/fluid: false.*fluid: true/i)

    expect(await listTree(outputDir)).toEqual(["prior.txt"])
    await expect(readFile(join(outputDir, "prior.txt"), "utf8")).resolves.toBe(priorEntry)
    expect((await readdir(vercelDir)).some((name) => name.startsWith(".b4-vercel-"))).toBe(false)
  })

  test("reconcileVercelJson: false skips the root vercel.json contract for prebuilt deploys", async () => {
    const appRoot = await createTargetFixture({
      "b4.config.ts":
        'export default { build: { targets: ["vercel"], vercel: { reconcileVercelJson: false } } }\n',
    })

    const { stderr, stdout } = await runTargetBuild(appRoot)

    const outputDir = join(appRoot, ".vercel", "output")
    expect(stderr.join("")).toBe("")
    expect(await listTree(outputDir)).toEqual([
      "config.json",
      join("functions", "b4.func", ".vc-config.json"),
      join("functions", "b4.func", "index.mjs"),
    ])
    expect(existsSync(join(appRoot, "vercel.json"))).toBe(false)
    expect(existsSync(join(appRoot, ".b4", "build", "vercel.json"))).toBe(false)
    // No `wrote ... vercel.json` artifact line. The notice itself names the
    // file it deliberately left alone, so match the artifact lines only.
    const report = stdout.join("")
    const artifactLines = report.split("\n").filter((line) => line.trim().startsWith("wrote "))
    expect(artifactLines).toHaveLength(3)
    expect(artifactLines.join("\n")).not.toContain("vercel.json")
    expect(report).toContain("reconcileVercelJson: false")
  })

  test("reconcileVercelJson: false leaves an authored vercel.json unread and untouched", async () => {
    // A prebuilt flow never runs buildCommand, so the target must not inspect
    // the file at all — not even the fluid: false conflict that fails the
    // reconciled path. The deployed project's Fluid setting is guidance, not
    // a build-time gate, once reconciliation is off.
    const authored = '{ "fluid": false }\n'
    const appRoot = await createTargetFixture({
      "b4.config.ts":
        'export default { build: { targets: ["vercel"], vercel: { reconcileVercelJson: false } } }\n',
      "vercel.json": authored,
    })

    const { stderr } = await runTargetBuild(appRoot)

    expect(stderr.join("")).toBe("")
    await expect(readFile(join(appRoot, "vercel.json"), "utf8")).resolves.toBe(authored)
    expect(existsSync(join(appRoot, ".b4", "build", "vercel.json"))).toBe(false)
    expect(existsSync(join(appRoot, ".vercel", "output", "config.json"))).toBe(true)
  })

  test("reconcileVercelJson: true keeps the reconciled root contract", async () => {
    const appRoot = await createTargetFixture({
      "b4.config.ts":
        'export default { build: { targets: ["vercel"], vercel: { reconcileVercelJson: true } } }\n',
    })

    const { stderr, stdout } = await runTargetBuild(appRoot)

    expect(stderr.join("")).toBe("")
    await expect(readFile(join(appRoot, "vercel.json"), "utf8")).resolves.toBe(
      EXPECTED_RECOMMENDED_VERCEL_CONFIG_JSON,
    )
    expect(stdout.join("")).toContain("vercel.json")
  })

  test("reports invocation cleanup failure after publishing valid final output", async () => {
    const appRoot = await createTargetFixture()
    const vercelDir = join(appRoot, ".vercel")
    const cleanupError = filesystemError("EPERM")
    let invocationDir: string | undefined
    await seedUnrelatedVercelFiles(vercelDir)
    const restoreFileOps = setVercelTargetCleanupFileOpsForTesting({
      rm: async (path) => {
        invocationDir = String(path)
        throw cleanupError
      },
    })

    let error: unknown
    try {
      error = await runTargetBuild(appRoot).catch((caught: unknown) => caught)
    } finally {
      restoreFileOps()
    }

    expect(error).toBeInstanceOf(CliError)
    expect(error).toMatchObject({ cause: cleanupError })
    expect(String(error)).toMatch(/final output remains valid/i)
    expect(invocationDir).toBeDefined()
    expect(String(error)).toContain(invocationDir)
    expect(existsSync(invocationDir as string)).toBe(true)
    await expect(validateVercelOutput(join(vercelDir, "output"))).resolves.toBeUndefined()
    await expectUnrelatedVercelFilesPreserved(vercelDir)
  })

  test("preserves primary build failure when invocation cleanup also fails", async () => {
    const appRoot = await createTargetFixture({
      "src/app/probe/index.ts": `export async function workflow() {
  await import("missing-vercel-cleanup-package")
  return { ok: true }
}
`,
    })
    const vercelDir = join(appRoot, ".vercel")
    const cleanupError = filesystemError("EIO")
    let invocationDir: string | undefined
    await seedUnrelatedVercelFiles(vercelDir)
    const restoreFileOps = setVercelTargetCleanupFileOpsForTesting({
      rm: async (path) => {
        invocationDir = String(path)
        throw cleanupError
      },
    })

    let error: unknown
    try {
      error = await runTargetBuild(appRoot).catch((caught: unknown) => caught)
    } finally {
      restoreFileOps()
    }

    expect(error).toBeInstanceOf(AggregateError)
    const aggregate = error as AggregateError
    const [primaryError, retainedCleanupError] = aggregate.errors
    expect(primaryError).toBeInstanceOf(CliError)
    expect(String(primaryError)).toMatch(/missing-vercel-cleanup-package.*function directory/is)
    expect(retainedCleanupError).toBe(cleanupError)
    expect(aggregate.cause).toBe(primaryError)
    expect(String(aggregate)).toContain("missing-vercel-cleanup-package")
    expect(invocationDir).toBeDefined()
    expect(String(aggregate)).toContain(invocationDir)
    expect(existsSync(invocationDir as string)).toBe(true)
    await expectUnrelatedVercelFilesPreserved(vercelDir)
  })

  test("declares esbuild as a production dependency", async () => {
    const manifest = JSON.parse(await readFile(join(cliPackageRoot, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>
      devDependencies?: Record<string, string>
    }

    expect(manifest.dependencies?.esbuild).toBe("^0.28.1")
    expect(manifest.devDependencies).not.toHaveProperty("esbuild")
  })

  test("selects only the Node or static default model importer for each bundle condition", async () => {
    const entry = join(cliPackageRoot, "..", "langchain", "dist", "chat-model-factory.js")
    const common = {
      bundle: true,
      entryPoints: [entry],
      format: "esm" as const,
      metafile: true,
      platform: "node" as const,
      write: false,
    }

    const nodeBundle = await buildBundle(common)
    const staticBundle = await buildBundle({
      ...common,
      conditions: ["b4-static-provider-imports", "module"],
    })
    const selectedLoaders = (result: typeof nodeBundle) =>
      Object.keys(result.metafile?.inputs ?? {})
        .filter((path) => path.endsWith("model-importer.js"))
        .map((path) => basename(path))
        .sort()

    expect(selectedLoaders(nodeBundle)).toEqual(["default-model-importer.js"])
    expect(selectedLoaders(staticBundle)).toEqual(["static-model-importer.js"])
  })
})

describe("Vercel output directory override", () => {
  const finalTree = [
    "config.json",
    join("functions", "b4.func", ".vc-config.json"),
    join("functions", "b4.func", "index.mjs"),
  ]

  test("build.vercel.outDir publishes the tree relative to the app root", async () => {
    const appRoot = await createTargetFixture({
      "b4.config.ts":
        'export default { build: { targets: ["vercel"], vercel: { outDir: "dist/vercel" } } }\n',
    })

    const { stderr, stdout } = await runTargetBuild(appRoot)

    const outputDir = join(appRoot, "dist", "vercel")
    expect(stderr.join("")).toBe("")
    expect(await listTree(outputDir)).toEqual(finalTree)
    expect(await readdir(join(appRoot, "dist"))).toEqual(["vercel"])
    expect(existsSync(join(appRoot, ".vercel", "output"))).toBe(false)
    const report = stdout.join("")
    for (const finalPath of finalTree) expect(report).toContain(join("dist", "vercel", finalPath))
    expect(report).not.toContain(join(".vercel", "output"))
    expect(report).not.toContain(".b4-vercel-")
    await expect(validateVercelOutput(outputDir)).resolves.toBeUndefined()
  })

  test("--out-dir wins over build.vercel.outDir and replaces the prior output there", async () => {
    const appRoot = await createTargetFixture({
      "b4.config.ts":
        'export default { build: { targets: ["vercel"], vercel: { outDir: "dist/from-config" } } }\n',
    })
    const outputDir = join(appRoot, "dist", "from-flag")
    await mkdir(outputDir, { recursive: true })
    await writeFile(join(outputDir, "stale.txt"), "stale bytes\n")

    const { stderr } = await runTargetBuild(appRoot, { outDir: "dist/from-flag" })

    expect(stderr.join("")).toBe("")
    expect(await listTree(outputDir)).toEqual(finalTree)
    expect(await readdir(join(appRoot, "dist"))).toEqual(["from-flag"])
    expect(existsSync(join(appRoot, ".vercel", "output"))).toBe(false)
    await expect(validateVercelOutput(outputDir)).resolves.toBeUndefined()
  })

  test("publishes to a directory outside the app root and leaves no staging behind", async () => {
    const appRoot = await createTargetFixture()
    const outsideRoot = await mkdtemp(join(tmpdir(), "b4-vercel-outside-"))
    tempDirs.push(outsideRoot)
    const outputDir = join(outsideRoot, "out")

    const { stderr } = await runTargetBuild(appRoot, { outDir: outputDir })

    expect(stderr.join("")).toBe("")
    expect(await listTree(outputDir)).toEqual(finalTree)
    expect(existsSync(join(appRoot, ".vercel", "output"))).toBe(false)
    expect(await readdir(outsideRoot)).toEqual(["out"])
    expect((await readdir(join(appRoot, ".vercel"))).some((name) => name.startsWith(".b4-"))).toBe(
      false,
    )
    await expect(validateVercelOutput(outputDir)).resolves.toBeUndefined()
  })

  test("rejects --out-dir when the vercel target is not configured", async () => {
    const appRoot = await createTargetFixture({
      "b4.config.ts": 'export default { build: { targets: ["langsmith"] } }\n',
    })

    const error = await runTargetBuild(appRoot, { outDir: "dist/vercel" }).catch(
      (caught: unknown) => caught,
    )

    expect(error).toBeInstanceOf(CliError)
    expect(String(error)).toMatch(/--out-dir.*"vercel"/s)
    expect(existsSync(join(appRoot, "dist"))).toBe(false)
    expect(existsSync(join(appRoot, ".b4", "build"))).toBe(false)
  })

  test.each([".", "..", "app root"])(
    "rejects an output directory (%s) that contains the app root",
    async (outDir) => {
      const appRoot = await createTargetFixture()

      const error = await runTargetBuild(appRoot, {
        outDir: outDir === "app root" ? appRoot : outDir,
      }).catch((caught: unknown) => caught)

      expect(error).toBeInstanceOf(CliError)
      expect(String(error)).toMatch(/output directory.*app root/s)
      expect(existsSync(join(appRoot, ".b4", "build"))).toBe(false)
      expect(existsSync(join(appRoot, ".vercel"))).toBe(false)
    },
  )
})

describe("transactional Vercel output publication", () => {
  test("publishes the first output when no prior output exists", async () => {
    const fixture = await createPublicationFixture()

    await publishVercelOutput(fixture)

    expect(existsSync(fixture.stagedOutput)).toBe(false)
    await expect(validateVercelOutput(join(fixture.vercelDir, "output"))).resolves.toBeUndefined()
    await expectUnrelatedVercelFilesPreserved(fixture.vercelDir)
  })

  test("replaces prior output, removes its backup, and preserves unrelated files", async () => {
    const fixture = await createPublicationFixture()
    const outputDir = join(fixture.vercelDir, "output")
    await mkdir(outputDir, { recursive: true })
    await writeFile(join(outputDir, "old.txt"), "old bytes\n")

    await publishVercelOutput(fixture)

    await expect(validateVercelOutput(outputDir)).resolves.toBeUndefined()
    await expectUnrelatedVercelFilesPreserved(fixture.vercelDir)
    expect((await readdir(fixture.vercelDir)).some(isBackupPath)).toBe(false)
  })

  test("an initial backup rename failure leaves the prior output untouched", async () => {
    const fixture = await createPublicationFixture()
    const outputDir = join(fixture.vercelDir, "output")
    const prior = "old exact bytes\n"
    const backupError = filesystemError("EACCES")
    await mkdir(outputDir, { recursive: true })
    await writeFile(join(outputDir, "old.txt"), prior)

    await expect(
      publishVercelOutput({
        ...fixture,
        fileOps: {
          rename: async (source, destination) => {
            if (source === outputDir && isBackupPath(String(destination))) throw backupError
            await rename(source, destination)
          },
          rm,
        },
      }),
    ).rejects.toMatchObject({ cause: backupError })
    await expect(readFile(join(outputDir, "old.txt"), "utf8")).resolves.toBe(prior)
    expect(existsSync(fixture.stagedOutput)).toBe(true)
    await expectUnrelatedVercelFilesPreserved(fixture.vercelDir)
  })

  test("a staged publication failure restores the exact prior output", async () => {
    const fixture = await createPublicationFixture()
    const outputDir = join(fixture.vercelDir, "output")
    const prior = "old exact bytes\n"
    const publicationError = filesystemError("EIO")
    await mkdir(outputDir, { recursive: true })
    await writeFile(join(outputDir, "old.txt"), prior)

    await expect(
      publishVercelOutput({
        ...fixture,
        fileOps: {
          rename: async (source, destination) => {
            if (source === fixture.stagedOutput && destination === outputDir) throw publicationError
            await rename(source, destination)
          },
          rm,
        },
      }),
    ).rejects.toMatchObject({ cause: publicationError })

    expect(await listTree(outputDir)).toEqual(["old.txt"])
    await expect(readFile(join(outputDir, "old.txt"), "utf8")).resolves.toBe(prior)
    expect((await readdir(fixture.vercelDir)).some(isBackupPath)).toBe(false)
    await expectUnrelatedVercelFilesPreserved(fixture.vercelDir)
  })

  test("a publication failure with no prior output leaves output absent", async () => {
    const fixture = await createPublicationFixture()
    const outputDir = join(fixture.vercelDir, "output")
    const publicationError = filesystemError("EIO")

    await expect(
      publishVercelOutput({
        ...fixture,
        fileOps: {
          rename: async (source, destination) => {
            if (source === fixture.stagedOutput && destination === outputDir) throw publicationError
            await rename(source, destination)
          },
          rm,
        },
      }),
    ).rejects.toMatchObject({ cause: publicationError })
    expect(existsSync(outputDir)).toBe(false)
    await expectUnrelatedVercelFilesPreserved(fixture.vercelDir)
  })

  test("backup cleanup failure keeps new output valid and the backup inspectable", async () => {
    const fixture = await createPublicationFixture()
    const outputDir = join(fixture.vercelDir, "output")
    const cleanupError = filesystemError("EIO")
    let backupPath: string | undefined
    await mkdir(outputDir, { recursive: true })
    await writeFile(join(outputDir, "old.txt"), "recoverable old bytes\n")

    await expect(
      publishVercelOutput({
        ...fixture,
        fileOps: {
          rename: async (source, destination) => {
            if (source === outputDir) backupPath = String(destination)
            await rename(source, destination)
          },
          rm: async (path, options) => {
            if (path === backupPath) throw cleanupError
            await rm(path, options)
          },
        },
      }),
    ).rejects.toMatchObject({
      cause: cleanupError,
      message: expect.stringMatching(/cleanup|remove.*backup/i),
    })

    await expect(validateVercelOutput(outputDir)).resolves.toBeUndefined()
    expect(backupPath).toBeDefined()
    await expect(readFile(join(backupPath as string, "old.txt"), "utf8")).resolves.toBe(
      "recoverable old bytes\n",
    )
    await expectUnrelatedVercelFilesPreserved(fixture.vercelDir)
  })

  test("rollback failure preserves the primary cause, both errors, and backup path", async () => {
    const fixture = await createPublicationFixture()
    const outputDir = join(fixture.vercelDir, "output")
    const publicationError = filesystemError("EIO")
    const rollbackError = filesystemError("EPERM")
    let backupPath: string | undefined
    await mkdir(outputDir, { recursive: true })
    await writeFile(join(outputDir, "old.txt"), "recoverable old bytes\n")

    const error = await publishVercelOutput({
      ...fixture,
      fileOps: {
        rename: async (source, destination) => {
          if (source === outputDir) {
            backupPath = String(destination)
            await rename(source, destination)
            return
          }
          if (source === fixture.stagedOutput && destination === outputDir) throw publicationError
          if (source === backupPath && destination === outputDir) throw rollbackError
          await rename(source, destination)
        },
        rm,
      },
    }).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(AggregateError)
    expect(error).toMatchObject({ cause: publicationError })
    expect((error as AggregateError).errors).toEqual([publicationError, rollbackError])
    expect(String(error)).toContain(backupPath)
    await expect(readFile(join(backupPath as string, "old.txt"), "utf8")).resolves.toBe(
      "recoverable old bytes\n",
    )
    expect(existsSync(outputDir)).toBe(false)
    await expectUnrelatedVercelFilesPreserved(fixture.vercelDir)
  })

  test("overlapping publications clean only their own backups", async () => {
    const first = await createPublicationFixture()
    const outputDir = join(first.vercelDir, "output")
    const cleanupStarted = createBarrier()
    const releaseCleanup = createBarrier()
    const cleanupError = filesystemError("EIO")
    let firstBackup: string | undefined
    let secondBackup: string | undefined
    await mkdir(outputDir, { recursive: true })
    await writeFile(join(outputDir, "old.txt"), "first old bytes\n")
    await writeFile(
      entryPath(first.stagedOutput),
      'import "node:fs"\nexport const publication = "first"\nexport default {}\n',
      "utf8",
    )

    const firstPublication = publishVercelOutput({
      ...first,
      fileOps: {
        rename: async (source, destination) => {
          if (source === outputDir) firstBackup = String(destination)
          await rename(source, destination)
        },
        rm: async (path, options) => {
          if (path === firstBackup) {
            cleanupStarted.release()
            await releaseCleanup.promise
            throw cleanupError
          }
          await rm(path, options)
        },
      },
    }).catch((caught: unknown) => caught)

    await cleanupStarted.promise
    await expect(readFile(entryPath(outputDir), "utf8")).resolves.toContain('"first"')

    const secondStagedOutput = join(first.vercelDir, ".b4-vercel-second", "output")
    await validOutput(secondStagedOutput)
    await writeFile(
      entryPath(secondStagedOutput),
      'import "node:fs"\nexport const publication = "second"\nexport default {}\n',
      "utf8",
    )
    try {
      await publishVercelOutput({
        stagedOutput: secondStagedOutput,
        outputDir: first.outputDir,
        fileOps: {
          rename: async (source, destination) => {
            if (source === outputDir) secondBackup = String(destination)
            await rename(source, destination)
          },
          rm,
        },
      })
    } finally {
      releaseCleanup.release()
    }

    const firstError = await firstPublication

    expect(firstError).toMatchObject({ cause: cleanupError })
    expect(firstBackup).toBeDefined()
    expect(secondBackup).toBeDefined()
    expect(secondBackup).not.toBe(firstBackup)
    await expect(readFile(join(firstBackup as string, "old.txt"), "utf8")).resolves.toBe(
      "first old bytes\n",
    )
    const backupPaths = (await readdir(first.vercelDir)).filter(isBackupPath)
    expect(backupPaths).toEqual([firstBackup ? basename(firstBackup) : undefined])
    await expect(validateVercelOutput(outputDir)).resolves.toBeUndefined()
    await expect(readFile(entryPath(outputDir), "utf8")).resolves.toContain('"second"')
    expect(existsSync(first.stagedOutput)).toBe(false)
    expect(existsSync(secondStagedOutput)).toBe(false)
    expect(existsSync(secondBackup as string)).toBe(false)
    await expectUnrelatedVercelFilesPreserved(first.vercelDir)
  })
})

describe("Build Output contract", () => {
  test("writes the exact Build Output API v3 metadata without an entry module", async () => {
    const outputDir = await createOutputDir()

    const metadata = await writeVercelMetadata(outputDir)

    expect(VERCEL_BUILD_OUTPUT_CONFIG).toEqual({
      routes: [{ dest: "/b4", src: "/(.*)" }],
      version: 3,
    })
    expect(VERCEL_FUNCTION_CONFIG).toEqual({
      handler: "index.mjs",
      launcherType: "Nodejs",
      runtime: "nodejs24.x",
      supportsResponseStreaming: true,
    })
    expect(metadata).toEqual({
      configPath: join(outputDir, "config.json"),
      functionConfigPath: functionConfigPath(outputDir),
      functionDir: functionDir(outputDir),
    })
    await expect(readFile(metadata.configPath, "utf8")).resolves.toBe(
      '{\n  "routes": [\n    {\n      "dest": "/b4",\n      "src": "/(.*)"\n    }\n  ],\n  "version": 3\n}\n',
    )
    await expect(readFile(metadata.functionConfigPath, "utf8")).resolves.toBe(
      '{\n  "handler": "index.mjs",\n  "launcherType": "Nodejs",\n  "runtime": "nodejs24.x",\n  "supportsResponseStreaming": true\n}\n',
    )
    await expect(lstat(entryPath(outputDir))).rejects.toMatchObject({
      code: "ENOENT",
    })
  })

  test("accepts a complete self-contained function and in-tree dependency", async () => {
    const outputDir = await createOutputDir()
    await validOutput(outputDir)
    await writeFile(
      entryPath(outputDir),
      'import "node:fs"\nimport { message } from "./message.mjs"\nexport { message }\n',
    )
    await writeFile(join(functionDir(outputDir), "message.mjs"), 'export const message = "ok"\n')

    await expect(validateVercelOutput(outputDir)).resolves.toBeUndefined()
  })

  test("accepts a genuine safe Node builtin", async () => {
    const outputDir = await createOutputDir()
    await validOutput(outputDir)
    await writeFile(
      entryPath(outputDir),
      'import { basename } from "node:path"\nexport { basename }\n',
    )

    await expect(validateVercelOutput(outputDir)).resolves.toBeUndefined()
  })

  test.each(["node:test", "node:test/reporters", "node:sqlite"])(
    "accepts the prefix-only Node builtin %s",
    async (specifier) => {
      const outputDir = await createOutputDir()
      await validOutput(outputDir)
      await writeFile(entryPath(outputDir), `import "${specifier}"\n`)

      await expect(validateVercelOutput(outputDir)).resolves.toBeUndefined()
    },
  )

  test("accepts a composed config.json that still routes to the runtime function", async () => {
    const outputDir = await createOutputDir()
    await validOutput(outputDir)
    await writeFile(
      join(outputDir, "config.json"),
      `${JSON.stringify(
        {
          images: { domains: [], sizes: [640] },
          overrides: { "index.html": { contentType: "text/html; charset=utf-8" } },
          routes: [
            { src: "/api/(.*)", dest: "/api" },
            { handle: "filesystem" },
            { src: "/(agui|threads)(/.*)?", dest: "/b4", check: true },
            { src: "/(.*)", dest: "/index.html" },
          ],
          version: 3,
        },
        null,
        2,
      )}\n`,
    )

    await expect(validateVercelOutput(outputDir)).resolves.toBeUndefined()
  })

  test("accepts an embedded data module bundled by esbuild", async () => {
    const outputDir = await createOutputDir()
    await validOutput(outputDir)
    await writeFile(
      entryPath(outputDir),
      'import answer from "data:text/javascript,export default 42"\nexport { answer }\n',
    )

    await expect(validateVercelOutput(outputDir)).resolves.toBeUndefined()
  })

  test("writes composed metadata for a renamed runtime function and explicit routes", async () => {
    const outputDir = await createOutputDir()
    const routes = [
      { dest: "/api", src: "/api/(.*)" },
      { handle: "filesystem" },
      { dest: "/b4", src: VERCEL_RUNTIME_ROUTE_SRC },
      { dest: "/index.html", src: "/(.*)" },
    ]

    const metadata = await writeVercelMetadata(outputDir, {
      functionName: "b4",
      routes,
    })

    expect(metadata).toEqual({
      configPath: join(outputDir, "config.json"),
      functionConfigPath: join(outputDir, "functions", "b4.func", ".vc-config.json"),
      functionDir: join(outputDir, "functions", "b4.func"),
    })
    expect(JSON.parse(await readFile(metadata.configPath, "utf8"))).toEqual({
      routes,
      version: 3,
    })
    await expect(readFile(metadata.functionConfigPath, "utf8")).resolves.toBe(
      '{\n  "handler": "index.mjs",\n  "launcherType": "Nodejs",\n  "runtime": "nodejs24.x",\n  "supportsResponseStreaming": true\n}\n',
    )
  })

  test("accepts a composed tree with static assets, an extra function, and user routes", async () => {
    const outputDir = await createOutputDir()
    await composedOutput(outputDir)

    await expect(validateVercelOutput(outputDir, { functionName: "b4" })).resolves.toBeUndefined()
  })

  test("rejects a composed tree whose config never routes to the runtime function", async () => {
    const outputDir = await createOutputDir()
    await composedOutput(outputDir)
    await writeFile(
      join(outputDir, "config.json"),
      JSON.stringify({ routes: [{ dest: "/api", src: "/(.*)" }], version: 3 }),
    )

    await expect(validateVercelOutput(outputDir, { functionName: "b4" })).rejects.toThrow(
      `${join(outputDir, "config.json")} property "routes" must contain a route with dest "/b4"`,
    )
  })

  test("rejects a config without the expected runtime function even when another function is routed", async () => {
    const outputDir = await createOutputDir()
    await writeVercelMetadata(outputDir, {
      functionName: "agent",
      routes: [{ handle: "filesystem" }, { dest: "/agent", src: "/(.*)" }],
    })
    await writeFile(
      join(outputDir, "functions", "agent.func", "index.mjs"),
      'import "node:fs"\nexport default {}\n',
      "utf8",
    )

    // Built for "agent", validated with the default name: the tree is
    // internally consistent, so only the name mismatch can reject it.
    await expect(validateVercelOutput(outputDir)).rejects.toThrow(
      `${join(outputDir, "config.json")} property "routes" must contain a route with dest "/b4"`,
    )
    await expect(
      validateVercelOutput(outputDir, { functionName: "agent" }),
    ).resolves.toBeUndefined()
  })

  test.each([
    {
      expected: 'property "routes[0].handle" must be "filesystem"',
      routes: [{ handle: "miss" }, { dest: "/b4", src: "/(.*)" }],
      name: "an unknown route phase",
    },
    {
      expected: 'property "routes[1].handle" may appear once',
      routes: [{ handle: "filesystem" }, { handle: "filesystem" }, { dest: "/b4", src: "/(.*)" }],
      name: "a repeated filesystem phase",
    },
    {
      expected: 'property "routes[0].dest" must be a string',
      routes: [{ dest: 1, src: "/(.*)" }],
      name: "a non-string route destination",
    },
    {
      expected: 'property "routes[0].src" must be a non-empty string',
      routes: [{ dest: "/b4" }],
      name: "a route without src",
    },
    {
      expected: 'property "routes" must be a non-empty array',
      routes: [],
      name: "an empty route list",
    },
  ])("rejects $name in a composed config", async ({ expected, routes }) => {
    const outputDir = await createOutputDir()
    await composedOutput(outputDir)
    await writeFile(join(outputDir, "config.json"), JSON.stringify({ routes, version: 3 }))

    await expect(validateVercelOutput(outputDir, { functionName: "b4" })).rejects.toThrow(
      `${join(outputDir, "config.json")} ${expected}`,
    )
  })

  test.each([
    {
      config: {
        handler: "index.mjs",
        launcherType: "Nodejs",
        runtime: "python3.12",
      },
      expected: 'property "runtime" must be a Node runtime',
      name: "a non-Node runtime",
    },
    {
      config: {
        handler: "index.mjs",
        launcherType: "Nodejs",
        maxDuration: 30,
        runtime: "nodejs24.x",
        extra: 1,
      },
      expected: 'property "extra" is not allowed',
      name: "an unknown property",
    },
    {
      config: {
        handler: "index.mjs",
        launcherType: "Nodejs",
        maxDuration: 0,
        runtime: "nodejs24.x",
      },
      expected: 'property "maxDuration" must be a positive integer',
      name: "a zero maxDuration",
    },
    {
      config: {
        handler: "index.mjs",
        launcherType: "Nodejs",
        runtime: "nodejs24.x",
        supportsResponseStreaming: "yes",
      },
      expected: 'property "supportsResponseStreaming" must be a boolean',
      name: "a non-boolean streaming flag",
    },
    {
      config: {
        handler: "main.mjs",
        launcherType: "Nodejs",
        runtime: "nodejs24.x",
      },
      expected: 'property "handler" must be "index.mjs"',
      name: "a foreign handler",
    },
  ])("rejects an extra function with $name", async ({ config, expected }) => {
    const outputDir = await createOutputDir()
    await composedOutput(outputDir)
    const configPath = join(outputDir, "functions", "api.func", ".vc-config.json")
    await writeFile(configPath, JSON.stringify(config))

    await expect(validateVercelOutput(outputDir, { functionName: "b4" })).rejects.toThrow(
      `${configPath} ${expected}`,
    )
  })

  test("rejects an extra function without an entry module", async () => {
    const outputDir = await createOutputDir()
    await composedOutput(outputDir)
    const apiEntry = join(outputDir, "functions", "api.func", "index.mjs")
    await rm(apiEntry)

    await expect(validateVercelOutput(outputDir, { functionName: "b4" })).rejects.toThrow(apiEntry)
  })

  test("rejects an extra function whose dependency escapes its directory", async () => {
    const outputDir = await createOutputDir()
    await composedOutput(outputDir)
    await writeFile(
      join(outputDir, "functions", "api.func", "index.mjs"),
      'import runtime from "../b4.func/index.mjs"\nexport { runtime }\n',
    )

    await expect(validateVercelOutput(outputDir, { functionName: "b4" })).rejects.toThrow(
      `Vercel function dependency resolves outside ${join(outputDir, "functions", "api.func")}`,
    )
  })

  test("keeps the runtime function config strict in a composed tree", async () => {
    const outputDir = await createOutputDir()
    await composedOutput(outputDir)
    const configPath = join(outputDir, "functions", "b4.func", ".vc-config.json")
    await writeFile(
      configPath,
      JSON.stringify({
        handler: "index.mjs",
        launcherType: "Nodejs",
        maxDuration: 30,
        runtime: "nodejs24.x",
      }),
    )

    await expect(validateVercelOutput(outputDir, { functionName: "b4" })).rejects.toThrow(
      `${configPath} property "maxDuration" is not allowed`,
    )
  })

  test.each([
    {
      expected: (outputDir: string) => join(outputDir, "config.json"),
      mutate: async (outputDir: string) => rm(join(outputDir, "config.json")),
      name: "missing config.json",
    },
    {
      expected: functionConfigPath,
      mutate: async (outputDir: string) => rm(functionConfigPath(outputDir)),
      name: "missing function config",
    },
    {
      expected: entryPath,
      mutate: async (outputDir: string) => rm(entryPath(outputDir)),
      name: "missing entry module",
    },
    {
      expected: (outputDir: string) => `${join(outputDir, "config.json")} property "version"`,
      mutate: async (outputDir: string) =>
        writeFile(
          join(outputDir, "config.json"),
          '{\n  "routes": [{ "src": "/(.*)", "dest": "/index" }],\n  "version": 2\n}\n',
        ),
      name: "wrong Build Output version",
    },
    {
      expected: (outputDir: string) => `${functionConfigPath(outputDir)} property "runtime"`,
      mutate: async (outputDir: string) =>
        writeFile(
          functionConfigPath(outputDir),
          '{\n  "handler": "index.mjs",\n  "launcherType": "Nodejs",\n  "runtime": "nodejs22.x"\n}\n',
        ),
      name: "wrong function runtime",
    },
    {
      expected: (outputDir: string) =>
        `${join(outputDir, "config.json")} property "routes" must contain a route with dest "/b4"`,
      mutate: async (outputDir: string) =>
        writeFile(
          join(outputDir, "config.json"),
          '{\n  "routes": [{ "src": "/(.*)", "dest": "/wrong" }],\n  "version": 3\n}\n',
        ),
      name: "missing runtime route",
    },
    {
      expected: (outputDir: string) =>
        `${join(outputDir, "config.json")} property "routes" must contain a route with dest "/b4"`,
      mutate: async (outputDir: string) =>
        writeFile(
          join(outputDir, "config.json"),
          '{\n  "routes": [{ "handle": "filesystem" }],\n  "version": 3\n}\n',
        ),
      name: "routes without any function destination",
    },
    {
      expected: (outputDir: string) =>
        `${join(outputDir, "config.json")} property "routes" must be an array`,
      mutate: async (outputDir: string) =>
        writeFile(
          join(outputDir, "config.json"),
          '{\n  "routes": { "src": "/(.*)", "dest": "/index" },\n  "version": 3\n}\n',
        ),
      name: "routes that is not an array",
    },
    {
      expected: (outputDir: string) => `${join(outputDir, "config.json")} property "routes[1]"`,
      mutate: async (outputDir: string) =>
        writeFile(
          join(outputDir, "config.json"),
          '{\n  "routes": [{ "src": "/(.*)", "dest": "/index" }, "/index"],\n  "version": 3\n}\n',
        ),
      name: "route entry that is not an object",
    },
    {
      expected: (outputDir: string) => `${functionConfigPath(outputDir)} property "extra"`,
      mutate: async (outputDir: string) =>
        writeFile(
          functionConfigPath(outputDir),
          '{\n  "handler": "index.mjs",\n  "launcherType": "Nodejs",\n  "runtime": "nodejs24.x",\n  "extra": true\n}\n',
        ),
      name: "extra function config property",
    },
    {
      expected: (outputDir: string) => join(outputDir, "config.json"),
      mutate: async (outputDir: string) => writeFile(join(outputDir, "config.json"), "not json\n"),
      name: "invalid config JSON",
    },
    {
      expected: entryPath,
      mutate: async (outputDir: string) => {
        await rm(entryPath(outputDir))
        await mkdir(entryPath(outputDir))
      },
      name: "entry module directory",
    },
  ])("rejects $name with the precise invalid location", async ({ expected, mutate }) => {
    const outputDir = await createOutputDir()
    await validOutput(outputDir)
    await mutate(outputDir)

    await expect(validateVercelOutput(outputDir)).rejects.toThrow(expected(outputDir))
  })

  test("rejects a function-tree symlink that resolves outside b4.func", async () => {
    const outputDir = await createOutputDir()
    const outsideDir = await mkdtemp(join(tmpdir(), "b4-vercel-outside-"))
    tempDirs.push(outsideDir)
    await validOutput(outputDir)
    const outsideFile = join(outsideDir, "outside.mjs")
    const linkedFile = join(functionDir(outputDir), "linked.mjs")
    await writeFile(outsideFile, "export default {}\n")
    await symlink(outsideFile, linkedFile)

    await expect(validateVercelOutput(outputDir)).rejects.toThrow(linkedFile)
  })

  test("rejects an escaping relative entry dependency", async () => {
    const outputDir = await createOutputDir()
    await validOutput(outputDir)
    await writeFile(entryPath(outputDir), 'import "../outside.mjs"\n')
    const escapingDependency = join(outputDir, "functions", "outside.mjs")
    await writeFile(escapingDependency, "export default {}\n")

    await expect(validateVercelOutput(outputDir)).rejects.toThrow(escapingDependency)
  })

  test("rejects an escaping literal dynamic entry dependency", async () => {
    const outputDir = await createOutputDir()
    await validOutput(outputDir)
    await writeFile(entryPath(outputDir), 'await import("../../outside.mjs")\n')
    const escapingDependency = join(outputDir, "outside.mjs")
    await writeFile(escapingDependency, "export default {}\n")

    await expect(validateVercelOutput(outputDir)).rejects.toThrow(escapingDependency)
  })

  test.each([
    {
      source: 'import/**/"../../outside.mjs"\n',
      title: "static import",
    },
    {
      source: 'export/**/{ value }/**/from/**/"../../outside.mjs"\n',
      title: "re-export",
    },
    {
      source: 'await import/**/("../../outside.mjs")\n',
      title: "dynamic import",
    },
  ])("rejects a comment-separated escaping $title", async ({ source }) => {
    const outputDir = await createOutputDir()
    await validOutput(outputDir)
    await writeFile(entryPath(outputDir), source)
    const escapingDependency = join(outputDir, "outside.mjs")
    await writeFile(escapingDependency, "export const value = true\n")

    await expect(validateVercelOutput(outputDir)).rejects.toThrow(escapingDependency)
  })

  test("rejects unresolved bare runtime package dependencies", async () => {
    const outputDir = await createOutputDir()
    await validOutput(outputDir)
    await writeFile(entryPath(outputDir), 'import "unbundled-runtime-package"\n')

    await expect(validateVercelOutput(outputDir)).rejects.toThrow(entryPath(outputDir))
  })

  test("rejects a comment-separated bare runtime package dependency", async () => {
    const outputDir = await createOutputDir()
    await validOutput(outputDir)
    await writeFile(entryPath(outputDir), 'import/**/"unbundled-runtime-package"\n')

    await expect(validateVercelOutput(outputDir)).rejects.toThrow(entryPath(outputDir))
  })

  test.each([
    { specifier: "https://example.com/runtime.mjs", title: "URL import" },
    { specifier: "node:not-a-real-builtin", title: "unknown node builtin" },
  ])("rejects an external $title", async ({ specifier }) => {
    const outputDir = await createOutputDir()
    await validOutput(outputDir)
    await writeFile(entryPath(outputDir), `import "${specifier}"\n`)

    await expect(validateVercelOutput(outputDir)).rejects.toThrow(specifier)
  })

  test("rejects node:module runtime-loader access", async () => {
    const outputDir = await createOutputDir()
    await validOutput(outputDir)
    await writeFile(join(outputDir, "outside.cjs"), "module.exports = 42\n")
    await writeFile(
      entryPath(outputDir),
      'import { createRequire } from "node:module"\nconst require = createRequire(import.meta.url)\nexport const answer = require("../../outside.cjs")\n',
    )

    await expect(validateVercelOutput(outputDir)).rejects.toThrow(/runtime loader|node:module/)
  })

  test("rejects a nonliteral dynamic runtime dependency", async () => {
    const outputDir = await createOutputDir()
    await validOutput(outputDir)
    await writeFile(
      entryPath(outputDir),
      'const dependency = "../../outside.mjs"\nawait import(dependency)\n',
    )

    await expect(validateVercelOutput(outputDir)).rejects.toThrow(entryPath(outputDir))
  })

  test("rejects a nonliteral dynamic import in a template expression", async () => {
    const outputDir = await createOutputDir()
    await validOutput(outputDir)
    await writeFile(
      entryPath(outputDir),
      `const dependency = "../../outside.mjs"
const value = \`\${/}/.test("}") ? import(dependency) : ""}\`
export { value }
`,
    )

    await expect(validateVercelOutput(outputDir)).rejects.toThrow(entryPath(outputDir))
  })

  test("ignores an import-like regular expression literal", async () => {
    const outputDir = await createOutputDir()
    await validOutput(outputDir)
    await writeFile(
      entryPath(outputDir),
      "const matcher = /import(variable)/\nexport { matcher }\n",
    )

    await expect(validateVercelOutput(outputDir)).resolves.toBeUndefined()
  })

  test("ignores an object method named import", async () => {
    const outputDir = await createOutputDir()
    await validOutput(outputDir)
    await writeFile(
      entryPath(outputDir),
      "const moduleFactory = { import(value) { return value } }\nexport { moduleFactory }\n",
    )

    await expect(validateVercelOutput(outputDir)).resolves.toBeUndefined()
  })

  test("ignores import-like text in comments and strings", async () => {
    const outputDir = await createOutputDir()
    await validOutput(outputDir)
    await writeFile(
      entryPath(outputDir),
      '// import "../../outside.mjs"\n/*\nimport "unbundled-runtime-package"\n*/\nconst note = `import("../../outside.mjs")`\nexport { note }\n',
    )

    await expect(validateVercelOutput(outputDir)).resolves.toBeUndefined()
  })

  test("uses Windows semantics to reject cross-drive containment", () => {
    expect(isVercelPathWithin("C:\\output\\functions\\b4.func", "D:\\outside.mjs", win32)).toBe(
      false,
    )
  })
})

describe("root vercel config", () => {
  test("writes the exact recommended config when the app has no root vercel.json", async () => {
    const { appRoot, buildDir } = await createVercelConfigDirs()
    const rootPath = join(appRoot, "vercel.json")
    const referencePath = join(buildDir, "vercel.json")
    const { io, stderr } = collectIo()

    expect(RECOMMENDED_VERCEL_CONFIG).toEqual(EXPECTED_RECOMMENDED_VERCEL_CONFIG)
    await expect(reconcileVercelConfig({ appRoot, buildDir, io })).resolves.toEqual({
      artifactPath: rootPath,
      created: true,
    })
    await expect(readFile(rootPath, "utf8")).resolves.toBe(recommendedVercelConfig())
    await expect(readFile(referencePath, "utf8")).rejects.toMatchObject({
      code: "ENOENT",
    })
    await expect(readdir(appRoot)).resolves.toEqual(["vercel.json"])
    expect(stderr).toEqual([])
  })

  test("preserves the generated root config on a second call", async () => {
    const { appRoot, buildDir } = await createVercelConfigDirs()
    const rootPath = join(appRoot, "vercel.json")
    await reconcileVercelConfig({ appRoot, buildDir })
    const firstContents = await readFile(rootPath, "utf8")

    await expect(reconcileVercelConfig({ appRoot, buildDir })).resolves.toEqual({
      artifactPath: rootPath,
      created: false,
    })
    await expect(readFile(rootPath, "utf8")).resolves.toBe(firstContents)
  })

  test("rejects a broken root symlink without creating its external target", async () => {
    const { appRoot, buildDir } = await createVercelConfigDirs()
    const rootPath = join(appRoot, "vercel.json")
    const outsideDir = await mkdtemp(join(tmpdir(), "b4-vercel-outside-"))
    const externalPath = join(outsideDir, "vercel.json")
    tempDirs.push(outsideDir)
    await symlink(externalPath, rootPath)

    try {
      await reconcileVercelConfig({ appRoot, buildDir })
      throw new Error("expected broken root symlink to fail")
    } catch (error) {
      expect(error).toBeInstanceOf(CliError)
      expect(error).toMatchObject({
        message: expect.stringContaining(rootPath),
      })
      expect((error as CliError).cause).toBeDefined()
    }
    await expect(lstat(rootPath)).resolves.toMatchObject({
      isSymbolicLink: expect.any(Function),
    })
    expect((await lstat(rootPath)).isSymbolicLink()).toBe(true)
    await expect(lstat(externalPath)).rejects.toMatchObject({ code: "ENOENT" })
    await expect(readdir(appRoot)).resolves.toEqual(["vercel.json"])
  })

  test("atomically replaces an existing reference symlink without changing its target", async () => {
    const { appRoot, buildDir } = await createVercelConfigDirs()
    const rootPath = join(appRoot, "vercel.json")
    const referencePath = join(buildDir, "vercel.json")
    const outsideDir = await mkdtemp(join(tmpdir(), "b4-vercel-outside-"))
    const externalPath = join(outsideDir, "preserved.json")
    const externalContents = "external content\n"
    tempDirs.push(outsideDir)
    await writeFile(rootPath, '{ "buildCommand": "unknown", "fluid": true }\n')
    await writeFile(externalPath, externalContents)
    await symlink(externalPath, referencePath)

    await expect(reconcileVercelConfig({ appRoot, buildDir })).resolves.toEqual({
      artifactPath: referencePath,
      created: false,
    })
    expect((await lstat(referencePath)).isSymbolicLink()).toBe(false)
    await expect(readFile(referencePath, "utf8")).resolves.toBe(recommendedVercelConfig())
    await expect(readFile(externalPath, "utf8")).resolves.toBe(externalContents)
  })

  test("reconciles a compliant root created by a root publication race", async () => {
    const { appRoot, buildDir } = await createVercelConfigDirs()
    const rootPath = join(appRoot, "vercel.json")
    const referencePath = join(buildDir, "vercel.json")
    const racedContents =
      '{ "fluid": true, "buildCommand": "node node_modules/@b4run/cli/dist/index.js build" }\n'
    const linkError = filesystemError("EEXIST")
    const { io, stderr } = collectIo()
    const restoreFileOps = setVercelConfigFileOpsForTesting({
      link: async (_temporaryPath, destinationPath) => {
        expect(destinationPath).toBe(rootPath)
        await writeFile(rootPath, racedContents)
        throw linkError
      },
    })

    try {
      await expect(reconcileVercelConfig({ appRoot, buildDir, io })).resolves.toEqual({
        artifactPath: rootPath,
        created: false,
      })
    } finally {
      restoreFileOps()
    }
    await expect(readFile(rootPath, "utf8")).resolves.toBe(racedContents)
    await expect(readFile(referencePath, "utf8")).rejects.toMatchObject({
      code: "ENOENT",
    })
    await expect(readdir(appRoot)).resolves.toEqual(["vercel.json"])
    expect(stderr).toEqual([])
  })

  test.each(["temporary write", "hard-link publication"])(
    "cleans the root temporary file when %s fails",
    async (failurePoint) => {
      const { appRoot, buildDir } = await createVercelConfigDirs()
      const rootPath = join(appRoot, "vercel.json")
      const injectedError = filesystemError("EIO")
      const restoreFileOps = setVercelConfigFileOpsForTesting(
        failurePoint === "temporary write"
          ? { writeFile: async () => await Promise.reject(injectedError) }
          : { link: async () => await Promise.reject(injectedError) },
      )

      try {
        await expect(reconcileVercelConfig({ appRoot, buildDir })).rejects.toMatchObject({
          cause: injectedError,
          message: expect.stringContaining(rootPath),
        })
      } finally {
        restoreFileOps()
      }
      await expect(lstat(rootPath)).rejects.toMatchObject({ code: "ENOENT" })
      await expect(readdir(appRoot)).resolves.toEqual([])
    },
  )

  test.each(["temporary write", "rename publication"])(
    "preserves the existing reference and cleans the temporary file when %s fails",
    async (failurePoint) => {
      const { appRoot, buildDir } = await createVercelConfigDirs()
      const rootPath = join(appRoot, "vercel.json")
      const referencePath = join(buildDir, "vercel.json")
      const priorReference = "previous reference\n"
      const injectedError = filesystemError("EIO")
      await writeFile(rootPath, '{ "buildCommand": "unknown", "fluid": true }\n')
      await writeFile(referencePath, priorReference)
      const restoreFileOps = setVercelConfigFileOpsForTesting(
        failurePoint === "temporary write"
          ? { writeFile: async () => await Promise.reject(injectedError) }
          : { rename: async () => await Promise.reject(injectedError) },
      )

      try {
        await expect(reconcileVercelConfig({ appRoot, buildDir })).rejects.toMatchObject({
          cause: injectedError,
          message: expect.stringContaining(referencePath),
        })
      } finally {
        restoreFileOps()
      }
      await expect(readFile(referencePath, "utf8")).resolves.toBe(priorReference)
      await expect(readdir(buildDir)).resolves.toEqual(["vercel.json"])
    },
  )

  test("does not invoke root publication writes for an existing compliant root", async () => {
    const { appRoot, buildDir } = await createVercelConfigDirs()
    const rootPath = join(appRoot, "vercel.json")
    const contents =
      '{ "fluid": true, "buildCommand": "node node_modules/@b4run/cli/dist/index.js build" }\n'
    const unexpectedWrite = new Error("root publication should not write")
    await writeFile(rootPath, contents)
    const restoreFileOps = setVercelConfigFileOpsForTesting({
      writeFile: async () => await Promise.reject(unexpectedWrite),
    })

    try {
      await expect(reconcileVercelConfig({ appRoot, buildDir })).resolves.toEqual({
        artifactPath: rootPath,
        created: false,
      })
    } finally {
      restoreFileOps()
    }
    await expect(readFile(rootPath, "utf8")).resolves.toBe(contents)
  })

  test("preserves a compliant root config byte-for-byte without a warning or reference", async () => {
    const { appRoot, buildDir } = await createVercelConfigDirs()
    const rootPath = join(appRoot, "vercel.json")
    const referencePath = join(buildDir, "vercel.json")
    const contents =
      '{ "fluid": true, "buildCommand": "node node_modules/@b4run/cli/dist/index.js build" }\n'
    const { io, stderr } = collectIo()
    await writeFile(rootPath, contents)

    await expect(reconcileVercelConfig({ appRoot, buildDir, io })).resolves.toEqual({
      artifactPath: rootPath,
      created: false,
    })
    await expect(readFile(rootPath, "utf8")).resolves.toBe(contents)
    await expect(readFile(referencePath, "utf8")).rejects.toMatchObject({
      code: "ENOENT",
    })
    expect(stderr).toEqual([])
  })

  test.each([
    ["spaces", " node  node_modules/@b4run/cli/dist/index.js   build "],
    ["tabs", "\tnode\t node_modules/@b4run/cli/dist/index.js\tbuild\t"],
  ])("accepts a direct command with only ASCII %s", async (_kind, buildCommand) => {
    const { appRoot, buildDir } = await createVercelConfigDirs()
    const rootPath = join(appRoot, "vercel.json")
    const referencePath = join(buildDir, "vercel.json")
    const contents = `${JSON.stringify({ buildCommand, fluid: true }, null, 2)}\n`
    const { io, stderr } = collectIo()
    await writeFile(rootPath, contents)

    await expect(reconcileVercelConfig({ appRoot, buildDir, io })).resolves.toEqual({
      artifactPath: rootPath,
      created: false,
    })
    await expect(readFile(rootPath, "utf8")).resolves.toBe(contents)
    await expect(readFile(referencePath, "utf8")).rejects.toMatchObject({
      code: "ENOENT",
    })
    expect(stderr).toEqual([])
  })

  test.each([
    ["non-breaking space", "\u00a0node node_modules/@b4run/cli/dist/index.js build"],
    ["form-feed", "\fnode node_modules/@b4run/cli/dist/index.js build"],
    ["carriage return", "node node_modules/@b4run/cli/dist/index.js build\r"],
    ["line feed", "node node_modules/@b4run/cli/dist/index.js build\n"],
    ["command chain", "node node_modules/@b4run/cli/dist/index.js build && echo nope"],
    ["semicolon", "node node_modules/@b4run/cli/dist/index.js build; echo nope"],
    ["extra argument", "node node_modules/@b4run/cli/dist/index.js build --prod"],
    ["environment prefix", "B4=1 node node_modules/@b4run/cli/dist/index.js build"],
    ["alternate path", "node ./node_modules/@b4run/cli/dist/index.js build"],
  ])("writes a reference and warning for a %s command variant", async (_kind, buildCommand) => {
    const { appRoot, buildDir } = await createVercelConfigDirs()
    const rootPath = join(appRoot, "vercel.json")
    const referencePath = join(buildDir, "vercel.json")
    const contents = `${JSON.stringify({ buildCommand, fluid: true }, null, 2)}\n`
    const { io, stderr } = collectIo()
    await writeFile(rootPath, contents)

    await expect(reconcileVercelConfig({ appRoot, buildDir, io })).resolves.toEqual({
      artifactPath: referencePath,
      created: false,
    })
    await expect(readFile(rootPath, "utf8")).resolves.toBe(contents)
    await expect(readFile(referencePath, "utf8")).resolves.toBe(recommendedVercelConfig())
    expect(stderr).toHaveLength(1)
    expect(stderr[0]).toContain(rootPath)
    expect(stderr[0]).toContain(referencePath)
  })

  test("does not establish or conflict with inherited build and fluid contracts", async () => {
    const { appRoot, buildDir } = await createVercelConfigDirs()
    const rootPath = join(appRoot, "vercel.json")
    const referencePath = join(buildDir, "vercel.json")
    const contents = "{}\n"
    const { io, stderr } = collectIo()
    const buildCommandDescriptor = Object.getOwnPropertyDescriptor(Object.prototype, "buildCommand")
    const fluidDescriptor = Object.getOwnPropertyDescriptor(Object.prototype, "fluid")
    await writeFile(rootPath, contents)

    try {
      Object.defineProperty(Object.prototype, "buildCommand", {
        configurable: true,
        value: "node node_modules/@b4run/cli/dist/index.js build",
      })
      Object.defineProperty(Object.prototype, "fluid", {
        configurable: true,
        value: false,
      })

      await expect(reconcileVercelConfig({ appRoot, buildDir, io })).resolves.toEqual({
        artifactPath: referencePath,
        created: false,
      })
      await expect(readFile(rootPath, "utf8")).resolves.toBe(contents)
      await expect(readFile(referencePath, "utf8")).resolves.toBe(recommendedVercelConfig())
      expect(stderr).toHaveLength(1)
      expect(stderr[0]).toContain("buildCommand")
      expect(stderr[0]).toContain("fluid")
    } finally {
      restoreProperty(Object.prototype, "buildCommand", buildCommandDescriptor)
      restoreProperty(Object.prototype, "fluid", fluidDescriptor)
    }
  })

  test("leaves extra valid user settings authoritative", async () => {
    const { appRoot, buildDir } = await createVercelConfigDirs()
    const rootPath = join(appRoot, "vercel.json")
    const referencePath = join(buildDir, "vercel.json")
    const contents = `{
  "buildCommand": "node node_modules/@b4run/cli/dist/index.js build",
  "fluid": true,
  "regions": ["sfo1"],
  "headers": [{ "source": "/(.*)", "headers": [{ "key": "x-user", "value": "kept" }] }]
}\n`
    await writeFile(rootPath, contents)

    await expect(reconcileVercelConfig({ appRoot, buildDir })).resolves.toEqual({
      artifactPath: rootPath,
      created: false,
    })
    await expect(readFile(rootPath, "utf8")).resolves.toBe(contents)
    await expect(readFile(referencePath, "utf8")).rejects.toMatchObject({
      code: "ENOENT",
    })
  })

  test.each([
    ["missing", { fluid: true }],
    ["unknown", { buildCommand: "b4 build", fluid: true }],
    ["non-string", { buildCommand: 42, fluid: true }],
  ])("writes one reference and warning for a %s build command", async (_kind, config) => {
    const { appRoot, buildDir } = await createVercelConfigDirs()
    const rootPath = join(appRoot, "vercel.json")
    const referencePath = join(buildDir, "vercel.json")
    const contents = `${JSON.stringify(config, null, 2)}\n`
    const { io, stderr } = collectIo()
    await writeFile(rootPath, contents)

    await expect(reconcileVercelConfig({ appRoot, buildDir, io })).resolves.toEqual({
      artifactPath: referencePath,
      created: false,
    })
    await expect(readFile(rootPath, "utf8")).resolves.toBe(contents)
    await expect(readFile(referencePath, "utf8")).resolves.toBe(recommendedVercelConfig())
    expect(stderr).toHaveLength(1)
    expect(stderr[0]).toContain(rootPath)
    expect(stderr[0]).toContain(referencePath)
    expect(stderr[0]).toContain("buildCommand")
  })

  test.each([
    ["omitted", { buildCommand: "node node_modules/@b4run/cli/dist/index.js build" }],
    [
      "non-true",
      {
        buildCommand: "node node_modules/@b4run/cli/dist/index.js build",
        fluid: "true",
      },
    ],
  ])("writes a portability warning when fluid is %s", async (_kind, config) => {
    const { appRoot, buildDir } = await createVercelConfigDirs()
    const rootPath = join(appRoot, "vercel.json")
    const referencePath = join(buildDir, "vercel.json")
    const contents = `${JSON.stringify(config, null, 2)}\n`
    const { io, stderr } = collectIo()
    await writeFile(rootPath, contents)

    await expect(reconcileVercelConfig({ appRoot, buildDir, io })).resolves.toEqual({
      artifactPath: referencePath,
      created: false,
    })
    await expect(readFile(rootPath, "utf8")).resolves.toBe(contents)
    await expect(readFile(referencePath, "utf8")).resolves.toBe(recommendedVercelConfig())
    expect(stderr).toHaveLength(1)
    expect(stderr[0]).toContain("fluid")
    expect(stderr[0]).toMatch(/portability/i)
    expect(stderr[0]).toMatch(/Dashboard defaults.*do not establish.*committed contract/i)
  })

  test("consolidates missing build and fluid contracts into one warning", async () => {
    const { appRoot, buildDir } = await createVercelConfigDirs()
    const rootPath = join(appRoot, "vercel.json")
    const referencePath = join(buildDir, "vercel.json")
    const contents = '{\n  "regions": ["sfo1"]\n}\n'
    const { io, stderr } = collectIo()
    await writeFile(rootPath, contents)

    await expect(reconcileVercelConfig({ appRoot, buildDir, io })).resolves.toEqual({
      artifactPath: referencePath,
      created: false,
    })
    await expect(readFile(rootPath, "utf8")).resolves.toBe(contents)
    expect(stderr).toHaveLength(1)
    expect(stderr[0]).toContain("buildCommand")
    expect(stderr[0]).toContain("fluid")
  })

  test("fails on explicit fluid false without changing the root or writing a reference", async () => {
    const { appRoot, buildDir } = await createVercelConfigDirs()
    const rootPath = join(appRoot, "vercel.json")
    const referencePath = join(buildDir, "vercel.json")
    const contents =
      '{ "buildCommand": "node node_modules/@b4run/cli/dist/index.js build", "fluid": false }\n'
    const { io, stderr } = collectIo()
    await writeFile(rootPath, contents)

    await expect(reconcileVercelConfig({ appRoot, buildDir, io })).rejects.toThrow(
      /supported lifecycle.*fluid: true/i,
    )
    await expect(readFile(rootPath, "utf8")).resolves.toBe(contents)
    await expect(readFile(referencePath, "utf8")).rejects.toMatchObject({
      code: "ENOENT",
    })
    expect(stderr).toEqual([])
  })

  test("fails for invalid root JSON with its path and parse error as the cause", async () => {
    const { appRoot, buildDir } = await createVercelConfigDirs()
    const rootPath = join(appRoot, "vercel.json")
    const referencePath = join(buildDir, "vercel.json")
    const contents = "{ invalid json\n"
    await writeFile(rootPath, contents)

    try {
      await reconcileVercelConfig({ appRoot, buildDir })
      throw new Error("expected invalid JSON to fail")
    } catch (error) {
      expect(error).toBeInstanceOf(CliError)
      expect(error).toMatchObject({
        message: expect.stringContaining(rootPath),
      })
      expect((error as CliError).cause).toBeInstanceOf(SyntaxError)
    }
    await expect(readFile(rootPath, "utf8")).resolves.toBe(contents)
    await expect(readFile(referencePath, "utf8")).rejects.toMatchObject({
      code: "ENOENT",
    })
  })

  test("still writes a reference for an unproven config when no io is supplied", async () => {
    const { appRoot, buildDir } = await createVercelConfigDirs()
    const rootPath = join(appRoot, "vercel.json")
    const referencePath = join(buildDir, "vercel.json")
    const contents = '{ "buildCommand": "b4 build", "fluid": true }\n'
    await writeFile(rootPath, contents)

    await expect(reconcileVercelConfig({ appRoot, buildDir })).resolves.toEqual({
      artifactPath: referencePath,
      created: false,
    })
    await expect(readFile(referencePath, "utf8")).resolves.toBe(recommendedVercelConfig())
    await expect(readFile(rootPath, "utf8")).resolves.toBe(contents)
  })
})
