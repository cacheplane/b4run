/*
 * Records what the 0.13 post's figures show, from the published packages.
 *
 *   pnpm --dir apps/web exec tsx app/components/blog/figures/release-0-13/capture.mts
 *
 * Needs Docker, with node:24-slim and node:22-slim pulled. Installs the pinned versions from
 * npm into a temporary folder, runs `b4 start` from there, and drives it over HTTP. The model
 * is @b4run/testing's scripted one; the servers, containers, files and permission decisions
 * are real. Every thread it creates is deleted, which removes its container and volume.
 * Writes two files beside itself: capture.json, the whole record, and shown.json, the part of
 * it the figures show.
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { createRequire } from "node:module"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { fileURLToPath, pathToFileURL } from "node:url"

const VERSION = "0.13.0"
const BEFORE = "0.12.0"
const PACKAGES = ["@b4run/cli", "@b4run/sdk", "@b4run/sandbox", "@b4run/testing"]
const SCOPE = "release-0-13"
const SMALL_IMAGE = "node:24-slim"
const LARGE_IMAGE = "node:22-slim"
const CAPTURE = fileURLToPath(new URL("./capture.json", import.meta.url))
const SHOWN = fileURLToPath(new URL("./shown.json", import.meta.url))
const REPO_ROOT = fileURLToPath(new URL("../../../../../../../", import.meta.url))

const root = realpathSync(mkdtempSync(join(tmpdir(), "b4-blog-release-0-13-")))
const servers = new Set<ChildProcess>()

// --- Installing, writing and running apps ---------------------------------

/**
 * One version, with its dependencies as npm resolved them on `day`, soon after its release.
 * A later LangGraph changes how these versions read a waiting approval.
 */
function install(version: string, day: string) {
  const folder = join(root, version)
  mkdirSync(folder)
  writeFileSync(join(folder, "package.json"), JSON.stringify({ private: true, type: "module" }))
  execFileSync(
    "npm",
    [
      "install",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      "--save-exact",
      `--before=${day}`,
      ...PACKAGES.map((name) => `${name}@${version}`),
      // @b4run/testing imports it for its conformance suites.
      "vitest@4",
    ],
    { cwd: folder, stdio: "inherit" },
  )
  const { resolve } = createRequire(join(folder, "package.json"))
  const packages = Object.fromEntries(
    PACKAGES.map((name) => {
      const manifest = readFileSync(join(folder, "node_modules", name, "package.json"), "utf8")
      const installed = (JSON.parse(manifest) as { version: string }).version
      if (installed !== version) throw new Error(`Installed ${name}@${installed}, not ${version}`)
      return [name, installed]
    }),
  )
  return {
    folder,
    packages,
    load: (specifier: string) => import(pathToFileURL(resolve(specifier)).href),
  }
}

type Files = Readonly<Record<string, string>>

function writeFiles(appRoot: string, files: Files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(appRoot, path)), { recursive: true })
    writeFileSync(join(appRoot, path), text)
  }
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer()
    server.on("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      const port = typeof address === "object" && address ? address.port : 0
      server.close(() => resolve(port))
    })
  })

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

interface Reply {
  readonly status: number
  // biome-ignore lint/suspicious/noExplicitAny: recorded JSON, checked by scenario.test.ts.
  readonly body: any
}

interface App {
  readonly url: string
  call(
    method: string,
    path: string,
    body?: unknown,
    headers?: Readonly<Record<string, string>>,
  ): Promise<Reply>
  stop(): Promise<void>
}

/** `b4 start` over an app folder. Not `b4 dev`, which restarts when a file changes. */
async function serve(appRoot: string, modelUrl: string): Promise<App> {
  const port = await freePort()
  const env = { ...process.env, OPENAI_BASE_URL: modelUrl, OPENAI_API_KEY: "test-not-used" }
  delete (env as Record<string, string | undefined>).B4_PERMISSIONS_MODE
  const bin = join(appRoot, "../node_modules/@b4run/cli/bin/b4.js")
  const child = spawn(
    process.execPath,
    [bin, "start", "--host", "127.0.0.1", "--port", String(port)],
    {
      cwd: appRoot,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    },
  )
  servers.add(child)
  let output = ""
  child.stdout.on("data", (chunk) => {
    output += chunk
  })
  child.stderr.on("data", (chunk) => {
    output += chunk
  })
  const url = `http://127.0.0.1:${port}`
  const call: App["call"] = async (method, path, body, headers = {}) => {
    const response = await fetch(`${url}${path}`, {
      method,
      headers: { "content-type": "application/json", ...headers },
      ...(body !== undefined
        ? { body: typeof body === "string" ? body : JSON.stringify(body) }
        : {}),
    })
    const text = await response.text()
    try {
      return { status: response.status, body: text ? JSON.parse(text) : undefined }
    } catch {
      return { status: response.status, body: text }
    }
  }
  const started = Date.now()
  for (;;) {
    if (child.exitCode !== null) throw new Error(`b4 start exited:\n${output}`)
    const ready = await call("GET", "/healthz").catch(() => undefined)
    if (ready?.status === 200) break
    if (Date.now() - started > 60_000) throw new Error(`b4 start did not start:\n${output}`)
    await pause(200)
  }
  return {
    url,
    call,
    async stop() {
      if (process.env.CAPTURE_DEBUG) console.log(output)
      const closed = new Promise((resolve) => child.once("close", resolve))
      child.kill("SIGTERM")
      await closed
      servers.delete(child)
    },
  }
}

// --- What a run said -------------------------------------------------------

const say = (route: string, content: string) => ({
  route,
  input: { messages: [{ role: "user", content }] },
})

const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf8" }).trim()

const imageIds = Object.fromEntries(
  [SMALL_IMAGE, LARGE_IMAGE].map((name) => [
    docker("image", "inspect", "--format", "{{.Id}}", name),
    name,
  ]),
)

interface DockerContainer {
  readonly Image: string
  readonly HostConfig: { readonly Memory: number; readonly NetworkMode: string }
}

/** The container one thread is running in, as Docker reports it. */
function containerOf(appRoot: string, threadId: string) {
  const operation = association(appRoot, threadId)?.intent.operationId
  const ids = docker(
    "ps",
    "-q",
    "--filter",
    "label=b4.workspace.role=session",
    "--filter",
    `label=b4.workspace.operation=${operation}`,
  )
    .split("\n")
    .filter(Boolean)
  if (ids.length !== 1) throw new Error(`${threadId} has ${ids.length} containers`)
  const [container] = JSON.parse(docker("inspect", ids[0] ?? "")) as DockerContainer[]
  if (!container) throw new Error("no container")
  return {
    image: imageIds[container.Image],
    memoryMb: container.HostConfig.Memory / 1024 / 1024,
    network: container.HostConfig.NetworkMode,
  }
}

/** Whatever an interrupted capture left behind. Matches this scope only. */
function removeLeftovers() {
  const mine = (labels: string) => labels.includes(`"scope":"${SCOPE}"`)
  const LABEL = '{{index .Config.Labels "b4.workspace.binding"}}'
  const lines = (text: string) => text.split("\n").filter(Boolean)
  for (const id of lines(docker("ps", "-aq", "--filter", "label=b4.workspace.binding")))
    if (mine(docker("inspect", "--format", LABEL, id))) docker("rm", "-f", id)
  for (const name of lines(
    docker("volume", "ls", "-q", "--filter", "label=b4.workspace.binding"),
  )) {
    const format = '{{index .Labels "b4.workspace.binding"}}'
    if (mine(docker("volume", "inspect", "--format", format, name))) docker("volume", "rm", name)
  }
}

/** A server-sent event stream's events, in order. */
const eventsOf = (text: string) =>
  text.split("\n\n").flatMap((block) => {
    const event = /^event: (.*)$/m.exec(block)?.[1]
    const data = /^data: (.*)$/m.exec(block)?.[1]
    return event ? [{ event, data: data ? JSON.parse(data) : undefined }] : []
  })

// biome-ignore lint/suspicious/noExplicitAny: loaded from the published package at run time.
let sqlite: any
const association = (appRoot: string, threadId: string) => {
  const reader = sqlite.openWorkspaceInstallationReader(appRoot)
  try {
    return reader.associations.get(threadId)
  } finally {
    reader.close()
  }
}
/** What B4.run stored for a thread. The owner's view, so only with the server stopped. */
function storedFor(appRoot: string, threadId: string) {
  const installation = sqlite.openWorkspaceInstallation(appRoot)
  try {
    return {
      record: installation.threadSandboxes.get(threadId) ?? null,
      grants: installation.threadSandboxes.grants(threadId),
    }
  } finally {
    installation.close()
  }
}

// --- The apps --------------------------------------------------------------

const PROJECT_SOURCE: Files = {
  "package.json": `${JSON.stringify(
    { name: "sums", private: true, type: "module", scripts: { test: "node --test" } },
    null,
    2,
  )}\n`,
  "src/add.js": "export const add = (a, b) => a - b\n",
  "src/add.test.js":
    'import assert from "node:assert/strict"\nimport { test } from "node:test"\nimport { add } from "./add.js"\n\ntest("adds", () => assert.equal(add(2, 3), 5))\n',
}
const PROJECT: Files = {
  // The folder that gives an app's agents their workspace tools.
  "workspace/.gitkeep": "",
  ...Object.fromEntries(
    Object.entries(PROJECT_SOURCE).map(([path, text]) => [`project/${path}`, text]),
  ),
}
const PROJECT_FILES = '["package.json", "src/add.js", "src/add.test.js"]'

const agentRoute = (prompt: string) =>
  `import { agent } from "@b4run/sdk"\n\nexport default agent({ model: "gpt-5.4-mini", systemPrompt: ${JSON.stringify(prompt)} })\n`

type Targets = Readonly<Record<string, { readonly image: string; readonly memoryMb: number }>>

/** The post's first config, with its targets table filled in. */
const builderConfig = (targets: Targets) => `import { config } from "@b4run/cli"
import { dockerSandbox } from "@b4run/sandbox"

const targets: Record<string, { image: string; memoryMb: number }> = ${JSON.stringify(targets)}

export default config({
  sandbox: {
    provider: dockerSandbox({
      scope: "${SCOPE}",
      images: (reference) => Object.values(targets).some((t) => t.image === reference),
    }),
    network: { mode: "deny" },
    thread: async ({ threadId, metadata }) => {
      const target = targets[String(metadata.target ?? "")]
      if (!target) throw new Error(\`thread \${threadId} names no known target\`)
      return {
        workspace: { source: { directory: "project", include: ${PROJECT_FILES} } },
        environment: { image: target.image },
        policy: { resources: { memoryMb: target.memoryMb } },
        permissions: { allow: { bash: ["npm test"] } },
      }
    },
  },
})
`

const TARGETS: Targets = {
  small: { image: SMALL_IMAGE, memoryMb: 1024 },
  large: { image: LARGE_IMAGE, memoryMb: 4096 },
}
/** The same table after someone edits it: `small` names another image and more memory. */
const CHANGED: Targets = { ...TARGETS, small: { image: LARGE_IMAGE, memoryMb: 2048 } }

type Script = {
  user(text: string): Script
  callsTool(name: string, args: object): Script
  replies(text: string): Script
  build(): readonly object[]
}
interface Testing {
  readonly script: () => Script
  readonly createAimock: (options: {
    readonly fixtures: readonly object[]
  }) => Promise<{ readonly baseUrl: string; close(): Promise<void> }>
}

/** What each tool call answered, from a stream's events. */
const answers = (reply: Reply) =>
  eventsOf(reply.body).flatMap(({ event, data }) => {
    if (event !== "tool_result") return []
    const { name, status, content } = data.output.kwargs
    const said = typeof content === "string" ? content : JSON.stringify(content)
    return [{ tool: name, status, content: said }]
  })

const packageJson = (name: string) => JSON.stringify({ name, private: true, type: "module" })

async function recordThreads(folder: string, { script, createAimock }: Testing) {
  const appRoot = join(folder, "builder")
  writeFiles(appRoot, {
    ...PROJECT,
    // A project whose tests pass: a session does not outlive a command that fails.
    "project/src/add.js": "export const add = (a, b) => a + b\n",
    "package.json": packageJson("builder"),
    "b4.config.ts": builderConfig(TARGETS),
    "src/app/build/index.ts": agentRoute("Run the project's tests."),
  })
  const model = await createAimock({
    fixtures: script()
      .user("Run the tests")
      .callsTool("runBash", { command: "npm test" })
      .replies("The tests pass.")
      .build(),
  })
  const threads: Record<string, string> = {}
  try {
    let app = await serve(appRoot, model.baseUrl)
    const create = async (name: string, target: string) => {
      const reply = await app.call("POST", "/threads", { metadata: { target } })
      threads[name] = reply.body.thread_id
      return reply.status
    }
    const run = (name: string) =>
      app.call("POST", `/threads/${threads[name]}/runs/wait`, say("/build#agent", "Run the tests"))
    const seen = async (name: string) => {
      const { status } = await run(name)
      return { status, container: containerOf(appRoot, threads[name] ?? "") }
    }

    const created = {
      small: await create("small", "small"),
      large: await create("large", "large"),
      unknown: await create("unknown", "medium"),
    }
    const small = await seen("small")
    const large = await seen("large")
    const refused = await run("unknown")
    const { message } = refused.body.error
    // The same refusal from a stream, which has answered 200 before the run starts.
    const refusedStream = await app.call(
      "POST",
      `/threads/${threads.unknown}/runs/stream`,
      say("/build#agent", "Run the tests"),
    )
    await app.stop()

    writeFiles(appRoot, { "b4.config.ts": builderConfig(CHANGED) })
    app = await serve(appRoot, model.baseUrl)
    const smallLater = await seen("small")
    await create("newSmall", "small")
    const newSmall = await seen("newSmall")
    await app.stop()
    const record = (name: string) => storedFor(appRoot, threads[name] ?? "").record
    const recorded = {
      targets: TARGETS,
      changedTargets: CHANGED,
      small: { created: created.small, ...small, record: record("small") },
      large: { created: created.large, ...large, record: record("large") },
      unknown: {
        created: created.unknown,
        status: refused.status,
        // The id is new on every capture; the figure needs only what was wrong.
        message: message.replaceAll(threads.unknown, "<id>"),
        stream: {
          status: refusedStream.status,
          error: eventsOf(refusedStream.body)
            .at(-1)
            ?.data.output.error.replaceAll(threads.unknown, "<id>"),
        },
        record: record("unknown"),
      },
      smallLater: { ...smallLater, record: record("small") },
      newSmall: { ...newSmall, record: record("newSmall") },
    }

    app = await serve(appRoot, model.baseUrl)
    for (const id of Object.values(threads)) await app.call("DELETE", `/threads/${id}`)
    await app.stop()
    return recorded
  } finally {
    await model.close()
  }
}

// --- Who did Always apply to? ----------------------------------------------

const ASKS = "Install the dependencies"
const AGAIN = "Install them again"
const COMMAND = "npm install"

/** The same app three ways: `resolver` is the only line that differs. */
const reviewedConfig = (resolver: string) => `import { config } from "@b4run/cli"
import { dockerSandbox } from "@b4run/sandbox"

const workspace = { source: { directory: "project", include: ${PROJECT_FILES} } }

export default config({
  sandbox: {
    provider: dockerSandbox({ scope: "${SCOPE}", image: "${SMALL_IMAGE}" }),
    network: { mode: "deny" },
    ${resolver},
  },
})
`

async function recordAlways(folder: string, name: string, resolver: string, testing: Testing) {
  const appRoot = join(folder, name)
  writeFiles(appRoot, {
    ...PROJECT,
    "package.json": packageJson(name),
    "b4.config.ts": reviewedConfig(resolver),
    "src/app/build/index.ts": agentRoute("Install what the project needs."),
  })
  const model = await testing.createAimock({
    fixtures: [
      ...testing
        .script()
        .user(ASKS)
        .callsTool("runBash", { command: COMMAND })
        .replies("Installed.")
        .build(),
      // The same thread's next turn, after four messages from the first.
      {
        match: { userMessage: AGAIN, turnIndex: 2 },
        response: {
          toolCalls: [{ id: "call_again", name: "runBash", arguments: { command: COMMAND } }],
        },
      },
      { match: { userMessage: AGAIN, turnIndex: 3 }, response: { content: "Installed again." } },
    ],
  })
  try {
    let app = await serve(appRoot, model.baseUrl)
    const create = async () => (await app.call("POST", "/threads", {})).body.thread_id as string
    /** One turn, as its stream told it: whether it asked, and what the command answered. */
    const told = (reply: Reply) => ({
      status: reply.status,
      asked: eventsOf(reply.body)
        .filter(({ event }) => event === "interrupt")
        .map(({ data }) => ({ interruptId: data.interruptId, ...data.detail })),
      answers: answers(reply),
    })
    const turn = async (threadId: string, text = ASKS) =>
      told(await app.call("POST", `/threads/${threadId}/runs/stream`, say("/build#agent", text)))
    const first = await create()
    const second = await create()
    const firstCall = await turn(first)
    const afterAlways = told(
      await app.call("POST", `/threads/${first}/resume`, {
        route: "/build#agent",
        resume: firstCall.asked.map(({ interruptId }) => ({
          interruptId,
          status: "resolved",
          payload: "always",
        })),
      }),
    )
    const sameThreadLater = await turn(first, AGAIN)
    const otherThread = await turn(second)
    const file = join(appRoot, ".b4/permissions.json")
    const permissionsFile = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null
    await app.stop()
    const grants = (threadId: string) => ({ ...storedFor(appRoot, threadId).grants })
    // 0.12 has no per-thread grants to read.
    const threadGrants = folder.endsWith(VERSION)
      ? { first: grants(first), second: grants(second) }
      : null
    app = await serve(appRoot, model.baseUrl)
    for (const id of [first, second]) await app.call("DELETE", `/threads/${id}`)
    await app.stop()
    return {
      resolver,
      command: COMMAND,
      firstCall,
      afterAlways,
      sameThreadLater,
      otherThread,
      permissionsFile,
      threadGrants,
      ...(threadGrants ? { grantsAfterDelete: grants(first) } : {}),
    }
  } finally {
    await model.close()
  }
}

// --- Hand over the files, read them back -----------------------------------

const AUTH = `const callers: Record<string, { id: string }> = {
  "Bearer controller": { id: "controller" },
  "Bearer other": { id: "other" },
}

export const principalOf = async (headers: Readonly<Record<string, string | undefined>>) =>
  callers[headers.authorization ?? ""]
`

/** The post's policy. */
const POLICY = `import { defineThreadAccess, deny, permit, type ThreadAccessRequest } from "@b4run/sdk"
import { principalOf } from "./auth.js"

const owned = async (req: ThreadAccessRequest) => {
  const user = await principalOf(req.headers)
  return user && req.thread?.access?.ownerId === user.id ? permit() : deny()
}

export default defineThreadAccess({
  create: async (req) => {
    const user = await principalOf(req.headers)
    if (!user) return deny()
    // The stamp on an upload is kept as its uploader.
    if (req.operation === "workspace.source.put") return permit({ ownerId: user.id })
    const uploadedBy = req.requestedWorkspace?.uploadedBy
    if (uploadedBy && !uploadedBy.some((uploader) => uploader.ownerId === user.id))
      return deny({ status: 403 })
    return permit({ ownerId: user.id })
  },
  fallback: owned,
})
`

const HANDOVER_CONFIG = `import { config } from "@b4run/cli"
import { dockerSandbox } from "@b4run/sandbox"

export default config({
  sandbox: {
    provider: dockerSandbox({ scope: "${SCOPE}", image: "${SMALL_IMAGE}" }),
    network: { mode: "deny" },
    stagedWorkspaces: true,
    workspaceRead: "http",
    thread: async ({ staged }) => {
      if (!staged) throw new Error("create threads with a staged workspace")
      if (staged.environmentLinks.length > 0) throw new Error("no environment links here")
      return { workspace: staged, permissions: { allow: { bash: ["npm test"] } } }
    },
  },
})
`

async function recordHandover(current: ReturnType<typeof install>, testing: Testing) {
  const appRoot = join(current.folder, "handover")
  writeFiles(appRoot, {
    "workspace/.gitkeep": "",
    "package.json": packageJson("handover"),
    "b4.config.ts": HANDOVER_CONFIG,
    "src/auth.ts": AUTH,
    "src/thread-access.ts": POLICY,
    "src/app/fix/index.ts": agentRoute("Fix the bug, then run the tests."),
  })
  const { createSourceBundle } = await current.load("@b4run/workspace/node")
  const { readThreadWorkspace } = await current.load("@b4run/cli/workspace")
  const bundle = createSourceBundle(
    Object.entries(PROJECT_SOURCE).map(([path, text]) => ({
      path,
      bytes: Buffer.from(text),
      executable: false,
    })),
  )
  const model = await testing.createAimock({
    fixtures: testing
      .script()
      .user("Fix add")
      .callsTool("editFile", { path: "src/add.js", oldText: "a - b", newText: "a + b" })
      .callsTool("runBash", { command: "npm test" })
      .replies("Fixed.")
      .build(),
  })
  const controller = { authorization: "Bearer controller" }
  const other = { authorization: "Bearer other" }
  const upload = `/workspace/sources/${bundle.digest}`
  const workspace = { sourceDigest: bundle.digest }
  const threads: string[] = []
  const run = async (app: App, id: string) =>
    app.call("POST", `/threads/${id}/runs/stream`, say("/fix#agent", "Fix add"), controller)
  const failure = (error: unknown) => {
    const { status, code, message } = error as { status: number; code: string; message: string }
    return { status, code, message }
  }
  try {
    let app = await serve(appRoot, model.baseUrl)
    const put = await app.call("PUT", upload, bundle, controller)
    const refusedCreate = await app.call("POST", "/threads", { workspace }, other)
    const create = await app.call("POST", "/threads", { workspace }, controller)
    const id = create.body.thread_id as string
    threads.push(id)
    const firstRun = await run(app, id)
    let readStatus = 0
    const read = await readThreadWorkspace(
      app.url,
      id,
      { root: "src" },
      {
        headers: controller,
        expectedSourceDigest: bundle.digest,
        fetch: async (...request: Parameters<typeof fetch>) => {
          const response = await fetch(...request)
          readStatus = response.status
          return response
        },
      },
    )
    const refusedRead = await readThreadWorkspace(app.url, id, {}, { headers: other }).catch(
      failure,
    )
    const otherSource = await readThreadWorkspace(
      app.url,
      id,
      {},
      {
        headers: controller,
        expectedSourceDigest: "0".repeat(64),
      },
    ).catch(failure)

    // Bytes that do not match the digest in the path, and an environment link.
    const wrongBytes = await app.call(
      "PUT",
      `/workspace/sources/${"0".repeat(64)}`,
      bundle,
      controller,
    )
    const unknownDigest = await app.call(
      "POST",
      "/threads",
      { workspace: { sourceDigest: "0".repeat(64) } },
      controller,
    )
    // node:24-slim has no Git, so a Git baseline cannot be made in it.
    const baseline = await app.call(
      "POST",
      "/threads",
      { workspace: { ...workspace, baseline: "git" } },
      controller,
    )
    threads.push(baseline.body.thread_id)
    const baselineRun = await run(app, baseline.body.thread_id)

    // Change the stored bytes between a create and its first run.
    const tampered = await app.call("POST", "/threads", { workspace }, controller)
    threads.push(tampered.body.thread_id)
    await app.stop()
    const db = new DatabaseSync(join(appRoot, ".b4/workspaces/state.sqlite"))
    db.prepare("UPDATE workspace_sources SET payload = replace(payload, ?, ?)").run(
      Buffer.from(PROJECT_SOURCE["src/add.js"] ?? "").toString("base64"),
      Buffer.from("export const add = (a, b) => a * b\n").toString("base64"),
    )
    db.close()
    app = await serve(appRoot, model.baseUrl)
    const tamperedRun = await run(app, tampered.body.thread_id)
    for (const thread of threads)
      await app.call("DELETE", `/threads/${thread}`, undefined, controller)
    await app.stop()

    const refusalOf = (reply: Reply) => ({ status: reply.status, body: reply.body })
    return {
      source: Object.keys(PROJECT_SOURCE),
      before: PROJECT_SOURCE["src/add.js"],
      digest: bundle.digest,
      upload: put,
      refusedCreate: refusalOf(refusedCreate),
      create: { status: create.status },
      firstRun: { status: firstRun.status, answers: answers(firstRun) },
      read: { status: readStatus, sourceDigest: read.sourceDigest, files: read.inspection.files },
      refusedRead,
      otherSource,
      wrongBytes,
      unknownDigest,
      baselineRun: eventsOf(baselineRun.body),
      tamperedRun: eventsOf(tamperedRun.body),
    }
  } finally {
    await model.close()
  }
}

try {
  const current = install(VERSION, "2026-09-30")
  const before = install(BEFORE, "2026-09-25")
  sqlite = await current.load("@b4run/sqlite-storage")
  const testing = (await current.load("@b4run/testing")) as Testing
  const threads = await recordThreads(current.folder, testing)
  const always = {
    before: await recordAlways(
      before.folder,
      "reviewed",
      "workspace: async () => workspace",
      testing,
    ),
    after: await recordAlways(
      current.folder,
      "reviewed",
      "thread: async () => ({ workspace, permissions: { allow: {} } })",
      testing,
    ),
    // The same version, with a resolver that says nothing about permissions.
    withoutPermissions: await recordAlways(
      current.folder,
      "shared",
      "thread: async () => ({ workspace })",
      testing,
    ),
  }
  const handover = await recordHandover(current, testing)
  writeFileSync(
    CAPTURE,
    JSON.stringify({
      packages: { before: before.packages, current: current.packages },
      threads,
      always,
      handover,
    }),
  )
  const { upload, refusedCreate, create, firstRun, read, digest } = handover
  writeFileSync(
    SHOWN,
    JSON.stringify({
      threads,
      always: { before: always.before, after: always.after },
      handover: { digest, upload, refusedCreate, create, firstRun, read },
    }),
  )
  execFileSync(
    "pnpm",
    [
      "exec",
      "biome",
      "format",
      "--write",
      "--config-path",
      "packages/config-biome/biome.json",
      CAPTURE,
      SHOWN,
    ],
    { cwd: REPO_ROOT, stdio: "inherit" },
  )
} finally {
  for (const server of servers) server.kill("SIGKILL")
  removeLeftovers()
  if (!process.env.CAPTURE_KEEP) rmSync(root, { recursive: true, force: true })
  else console.log(root)
}
