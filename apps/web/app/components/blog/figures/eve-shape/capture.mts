/*
 * Records what the eve post's figures show: one small B4.run app whose server
 * process is stopped and replaced in the middle of a conversation, and again
 * while a call waits for approval.
 *
 *   pnpm --dir apps/web exec tsx app/components/blog/figures/eve-shape/capture.mts
 *
 * Needs the workspace packages built. Writes the app to a temporary folder that
 * resolves @b4run/* from this repository, and runs `b4 start` there as a real
 * process, over HTTP, on the default SQLite store. At each moment the store file
 * is read directly, so what it holds while no server is running is recorded too.
 * The model is @b4run/testing's scripted one, and no provider is called. Writes
 * two files beside itself: capture.json, the whole record, and shown.json, the
 * part of it the figures show.
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { fileURLToPath } from "node:url"
import { createAimock, script } from "@b4run/testing"
import { toShown } from "./to-shown"

const PACKAGES = ["cli", "core", "langchain", "sdk", "sqlite-storage", "testing"]
const CAPTURE = fileURLToPath(new URL("./capture.json", import.meta.url))
const SHOWN = fileURLToPath(new URL("./shown.json", import.meta.url))
const REPO_ROOT = fileURLToPath(new URL("../../../../../../../", import.meta.url))
/** Where the runtime keeps a thread, its runs and its open questions. */
const STORE = ".b4/agent-protocol/v1/runtime.sqlite"
const AGENT = "/support#agent"

// --- The app ---------------------------------------------------------------

/** The post prints these files as they are. */
const APP = {
  "src/app/support/index.ts": `import { agent } from "@b4run/sdk"

export default agent({
  model: "gpt-5.4-mini",
  systemPrompt: "You help customers with their orders.",
  tools: { approve: [{ tool: "refundOrder", allowAlways: false }] },
})
`,
  "src/app/support/tools/lookupOrder.ts": `export const description = "Look up an order."

export default async ({ orderId }: { readonly orderId: string }) => {
  return { orderId, status: "shipped", arrives: "Thursday" }
}
`,
  "src/app/support/tools/refundOrder.ts": `import { appendFile } from "node:fs/promises"

export const description = "Refund an order."

export default async ({ orderId }: { readonly orderId: string }) => {
  await appendFile("refunds.log", \`\${orderId} by process \${process.pid}\\n\`)
  return { orderId, refunded: true }
}
`,
} as const

/** The same tool, slow enough to be killed after it writes and before it returns. */
const SLOW_REFUND = APP["src/app/support/tools/refundOrder.ts"].replace(
  "  return {",
  "  await new Promise((resolve) => setTimeout(resolve, 5000))\n  return {",
)

const PROMPTS = {
  where: "Where is order 1042?",
  friday: "Will it be here by Friday?",
  refund: "Refund order 1042",
} as const

const root = realpathSync(mkdtempSync(join(tmpdir(), "b4-blog-eve-shape-")))
const servers = new Set<ChildProcess>()
const model = await createAimock({
  fixtures: [
    script()
      .user(PROMPTS.where)
      .callsTool("lookupOrder", { orderId: "1042" })
      .replies("Order 1042 has shipped. It arrives on Thursday."),
    script().user(PROMPTS.friday).replies("Yes, it arrives on Thursday."),
    script()
      .user(PROMPTS.refund)
      .callsTool("refundOrder", { orderId: "1042" })
      .replies("Order 1042 is refunded."),
  ].flatMap((turn) => turn.build()),
})

const env: NodeJS.ProcessEnv = {
  ...process.env,
  OPENAI_BASE_URL: model.baseUrl,
  OPENAI_API_KEY: "test-not-used",
  B4_TELEMETRY_DISABLED: "1",
}
delete env.B4_PERMISSIONS_MODE

/** A folder holding the app, with its types generated. */
function createApp(name: string, files: Readonly<Record<string, string>> = APP) {
  const appRoot = join(root, name)
  const all = {
    "package.json": JSON.stringify({ name, private: true, type: "module" }),
    "b4.config.ts": "export default {}\n",
    ...files,
  }
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(appRoot, path)), { recursive: true })
    writeFileSync(join(appRoot, path), text)
  }
  mkdirSync(join(appRoot, "node_modules/@b4run"), { recursive: true })
  for (const name of PACKAGES)
    symlinkSync(join(REPO_ROOT, "packages", name), join(appRoot, "node_modules/@b4run", name))
  execFileSync(process.execPath, [join(appRoot, BIN), "typegen"], { cwd: appRoot, env })
  return appRoot
}
const BIN = "node_modules/@b4run/cli/bin/b4.js"

// --- Real server processes -------------------------------------------------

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

async function serve(appRoot: string) {
  const port = await freePort()
  const child = spawn(
    process.execPath,
    [join(appRoot, BIN), "start", "--host", "127.0.0.1", "--port", String(port)],
    { cwd: appRoot, env, stdio: ["ignore", "pipe", "pipe"] },
  )
  servers.add(child)
  let output = ""
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (chunk) => {
      output += chunk
    })
  const call = async (method: string, path: string, body?: unknown): Promise<Reply> => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { "content-type": "application/json" },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
    return { status: response.status, body: await response.json() }
  }
  const started = Date.now()
  for (;;) {
    if (child.exitCode !== null) throw new Error(`b4 start exited:\n${output}`)
    const ready = await call("GET", "/readyz").catch(() => undefined)
    if (ready?.status === 200) break
    if (Date.now() - started > 60_000) throw new Error(`b4 start did not start:\n${output}`)
    await pause(100)
  }
  return {
    pid: child.pid as number,
    call,
    /** Ends the process and reports how it went. */
    async stop(signal: "SIGTERM" | "SIGKILL") {
      const closed = new Promise<{ code: number | null; signal: string | null }>((resolve) =>
        child.once("close", (code, by) => resolve({ code, signal: by })),
      )
      child.kill(signal)
      const exit = await closed
      servers.delete(child)
      const refused = await call("GET", "/healthz").then(
        () => false,
        () => true,
      )
      return { sent: signal, exit, refusesConnections: refused }
    },
  }
}
type Server = Awaited<ReturnType<typeof serve>>

// --- What was said, and what was kept --------------------------------------

interface WireMessage {
  readonly role: string
  readonly content: unknown
  readonly tool_calls?: readonly {
    readonly name?: string
    readonly args?: unknown
    readonly function?: { readonly name: string; readonly arguments: string }
  }[]
}
/** A message without its ids, timings and token counts. */
const plain = ({ role, content, tool_calls }: WireMessage) => ({
  role,
  content,
  ...(tool_calls?.length
    ? {
        calls: tool_calls.map((call) => ({
          name: call.name ?? call.function?.name,
          args: call.args ?? JSON.parse(call.function?.arguments ?? "{}"),
        })),
      }
    : {}),
})

const ask = async (server: Server, threadId: string, content: string) => {
  const requestsBefore = model.getRequests().length
  const input = { messages: [{ role: "user", content }] }
  const body = { thread_id: threadId, agent_id: AGENT, input }
  const reply = await server.call("POST", "/runs/wait", body)
  return {
    pid: server.pid,
    request: { method: "POST", path: "/runs/wait", body: { agent_id: AGENT, input } },
    status: reply.status,
    ...(reply.status === 200
      ? {
          run: reply.body.run.status,
          // A run that stops to ask answers without the thread's messages.
          ...(reply.body.messages ? { messages: reply.body.messages.map(plain) } : {}),
        }
      : { error: reply.body }),
    sentToModel: model
      .getRequests()
      .slice(requestsBefore)
      .map(({ body: sent }) => ((sent?.messages ?? []) as WireMessage[]).map(plain)),
  }
}

const readThread = async (server: Server, threadId: string) => {
  const { status, body } = await server.call("GET", `/threads/${threadId}`)
  if (status !== 200) return { pid: server.pid, status, error: body }
  const { pending, run } = body.metadata.b4
  return {
    pid: server.pid,
    status,
    thread: body.status,
    messages: body.messages.map(plain),
    pending,
    run: { status: run.status, reason: run.reason, effectsUncertain: run.effectsUncertain },
  }
}

/** The thread as its file holds it, read without B4.run. */
function readStore(appRoot: string, threadId: string) {
  const database = new DatabaseSync(join(appRoot, STORE), { readOnly: true })
  try {
    const row = database
      .prepare("SELECT payload FROM threads WHERE thread_id = ?")
      .get(threadId) as { payload: string }
    const { thread } = JSON.parse(row.payload)
    const pending = database
      .prepare("SELECT status, payload FROM pending WHERE thread_id = ?")
      .all(threadId) as { status: string; payload: string }[]
    return {
      thread: thread.status,
      messages: thread.messages.map(plain),
      pending: pending.map(({ status, payload }) => {
        const { detail } = JSON.parse(payload).input.data.payload.request
        return { status, tool: detail.toolName, args: detail.argsPreview }
      }),
    }
  } finally {
    database.close()
  }
}

/** One line for each time the refund tool ran. */
const refunds = (appRoot: string) =>
  existsSync(join(appRoot, "refunds.log"))
    ? readFileSync(join(appRoot, "refunds.log"), "utf8").trim().split("\n")
    : []

const createThread = async (server: Server) =>
  (await server.call("POST", "/threads", {})).body.thread_id as string

/** The command that answers the one open question of a parked thread. */
function decide(thread: Awaited<ReturnType<typeof readThread>>, decision: "once" | "deny") {
  const [prompt, ...others] = thread.pending ?? []
  if (!prompt || others.length > 0) throw new Error("Expected one open question")
  return {
    id: 1,
    method: "input.respond",
    params: {
      namespace: prompt.namespace,
      interruptId: prompt.data.interruptId,
      response: { decision },
    },
  }
}
const respond = async (
  server: Server,
  threadId: string,
  command: ReturnType<typeof decide>,
  wait: boolean,
) => {
  const { status, body } = await server.call("POST", `/threads/${threadId}/commands`, command)
  const runId: string | undefined = body.result?.runId
  const settled = wait && runId ? await server.call("GET", `/runs/${runId}/wait`) : undefined
  return {
    pid: server.pid,
    decision: command.params.response.decision,
    status,
    type: body.type,
    ...(body.error ? { error: body.error, message: body.message } : {}),
    ...(settled
      ? { run: settled.body.run.status, messages: settled.body.messages.map(plain) }
      : {}),
  }
}

// --- The recordings --------------------------------------------------------

/** A turn, a stop, a new process, and the next turn. */
async function recordConversation() {
  const appRoot = createApp("conversation")
  let server = await serve(appRoot)
  const threadId = await createThread(server)
  const store = () => readStore(appRoot, threadId)
  const first = { ...(await ask(server, threadId, PROMPTS.where)), store: store() }
  const stopped = { ...(await server.stop("SIGTERM")), store: store() }
  server = await serve(appRoot)
  const restored = { ...(await readThread(server, threadId)), store: store() }
  const second = { ...(await ask(server, threadId, PROMPTS.friday)), store: store() }
  await server.stop("SIGTERM")

  // The same restart without the store, which is what failing looks like.
  rmSync(join(appRoot, ".b4"), { recursive: true })
  server = await serve(appRoot)
  const withoutStore = {
    thread: await readThread(server, threadId),
    next: await ask(server, threadId, PROMPTS.friday),
  }
  await server.stop("SIGTERM")
  return { first, stopped, restored, second, withoutStore }
}

/** A run that asks, a killed process, a new one, and the answer, sent twice. */
async function recordApproval() {
  const appRoot = createApp("approval")
  let server = await serve(appRoot)
  const threadId = await createThread(server)
  /** What is on disk at this moment: the thread's store, and the refunds made. */
  const disk = () => ({ store: readStore(appRoot, threadId), refunds: refunds(appRoot) })
  const asked = { ...(await ask(server, threadId, PROMPTS.refund)), ...disk() }
  const parked = await readThread(server, threadId)
  const killed = { ...(await server.stop("SIGKILL")), ...disk() }
  server = await serve(appRoot)
  const restored = { ...(await readThread(server, threadId)), ...disk() }
  const command = decide(restored, "once")
  const answered = { ...(await respond(server, threadId, command, true)), ...disk() }
  const again = { ...(await respond(server, threadId, command, true)), ...disk() }
  const settled = await readThread(server, threadId)
  await server.stop("SIGTERM")
  return { asked, parked, killed, restored, answered, again, settled }
}

/** The process ends after the approved tool has acted and before it returns. */
async function recordMidTool(signal: "SIGTERM" | "SIGKILL") {
  const appRoot = createApp(`mid-tool-${signal.toLowerCase()}`, {
    ...APP,
    "src/app/support/tools/refundOrder.ts": SLOW_REFUND,
  })
  let server = await serve(appRoot)
  const threadId = await createThread(server)
  await ask(server, threadId, PROMPTS.refund)
  const command = decide(await readThread(server, threadId), "once")
  await respond(server, threadId, command, false)
  while (refunds(appRoot).length === 0) await pause(20)
  const ended = await server.stop(signal)
  server = await serve(appRoot)
  // Long enough for a second run of the slow tool to show, if there were one.
  await pause(8000)
  const restored = await readThread(server, threadId)
  const next = await ask(server, threadId, PROMPTS.where)
  const other = await ask(server, await createThread(server), PROMPTS.where)
  await server.stop("SIGTERM")
  return { ended, restored, next, newThread: other, refunds: refunds(appRoot) }
}

try {
  const packages = Object.fromEntries(
    PACKAGES.map((name) => {
      const manifest = readFileSync(join(REPO_ROOT, "packages", name, "package.json"), "utf8")
      return [`@b4run/${name}`, (JSON.parse(manifest) as { version: string }).version]
    }),
  )
  const conversation = await recordConversation()
  // What the model was told a tool takes: generated from its signature.
  const [firstRequest] = model.getRequests()
  const approval = await recordApproval()
  const midTool = {
    killed: await recordMidTool("SIGKILL"),
    stopped: await recordMidTool("SIGTERM"),
  }
  const capture = {
    packages,
    store: STORE,
    app: APP,
    slowRefund: SLOW_REFUND,
    tools: firstRequest?.body?.tools,
    conversation,
    approval,
    midTool,
  }
  writeFileSync(CAPTURE, JSON.stringify(capture))
  writeFileSync(SHOWN, JSON.stringify(toShown(capture)))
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
  for (const child of servers) child.kill("SIGKILL")
  await model.close()
  rmSync(root, { recursive: true, force: true })
}
