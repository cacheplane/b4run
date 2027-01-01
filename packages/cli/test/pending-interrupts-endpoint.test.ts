import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { B4_TURN_METADATA_KEY, readPersistedTurnEnd, type ThreadAccessPolicy } from "@b4run/sdk"
import type { RecoveryV1 } from "@b4run/sdk/agent-protocol"
import type { RunnableConfig } from "@langchain/core/runnables"
import { MemorySaver } from "@langchain/langgraph"
import {
  type BaseCheckpointSaver,
  type CheckpointPendingWrite,
  type CheckpointTuple,
  emptyCheckpoint,
} from "@langchain/langgraph-checkpoint"
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"
import { type B4PostgresSaver, postgresCheckpointer } from "../../postgres-storage/dist/node.js"
import { createAimock } from "../../testing/dist/aimock-runner.js"
import { script } from "../../testing/dist/fixture-builder.js"
import { readPendingInterrupts } from "../src/lib/dev/pending-interrupts.ts"
import { createRuntimeFetchHandler } from "../src/lib/dev/runtime-fetch-handler.js"
import { terminalStatus } from "../src/lib/dev/terminal-status.js"
import { memoryThreadsStore } from "./helpers/fetch-entry-fixture.ts"
import { headerAuth } from "./helpers/header-auth.ts"
import { atomicWriteLines, waitForFile } from "./helpers/probe-file.js"
import { createStandaloneNativeHandler } from "./helpers/standalone-native.ts"

const cleanup: Array<() => Promise<void> | void> = []

afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn()
})

// ---------------------------------------------------------------------------
// Fixture routes
// ---------------------------------------------------------------------------

/** Plain graph route: completes immediately, never parks, never checkpoints. */
const ECHO_ROUTE = ["export const graph = async () => ({ ok: true })", ""].join("\n")

/** Blocking graph route (same shape as run-cancellation.test.ts): holds the
 * run slot until a release file appears, so a cancel can land mid-run. It
 * observes ctx.stopSignal only after that awaited work finishes. */
const BLOCKING_ROUTE = [
  'import { readFile, rename, writeFile } from "node:fs/promises"',
  "export const graph = async (",
  "  input: { startedFile?: string; releaseFile?: string } | undefined,",
  "  ctx: { signal: AbortSignal; stopSignal?: AbortSignal },",
  ") => {",
  "  if (input?.startedFile) {",
  ...atomicWriteLines("input.startedFile", "'started'", "    "),
  "  }",
  "  const deadline = Date.now() + 15000",
  "  while (Date.now() < deadline) {",
  "    if (!input?.releaseFile) break",
  "    try { await readFile(input.releaseFile, 'utf8'); break } catch {}",
  "    await new Promise((r) => setTimeout(r, 25))",
  "  }",
  "  ctx.stopSignal?.throwIfAborted()",
  "  return { ok: true }",
  "}",
  "",
].join("\n")

/** Agent route whose `deployProd` tool requires human approval, so the first
 * call to it parks the turn on a real checkpointer-backed HITL interrupt. */
const PARK_ROUTE = [
  'import { agent } from "@b4run/sdk"',
  "export default agent({",
  '  model: "gpt-5-mini",',
  '  systemPrompt: "You are a test agent. Use the provided tools when asked.",',
  '  tools: { approve: ["deployProd"] },',
  "})",
  "",
].join("\n")

/** Agent route that cannot resolve its model, so the turn fails BEFORE its
 * graph executes — no checkpoint written, nothing consumed. Agent-kind, so it
 * gets past the `canPark` short-circuit that a plain graph stops at. */
const BROKEN_AGENT_ROUTE = [
  'import { agent } from "@b4run/sdk"',
  "export default agent({",
  '  model: "definitely-not-a-real-model-id",',
  '  systemPrompt: "You are a test agent.",',
  "})",
  "",
].join("\n")

/** Ordinary ungated tool that simply takes a while. Paired with the approve-gated
 * deployProd in ONE assistant turn, it keeps the superstep alive after the
 * permission interrupt has already been written — the window in which a parked
 * /runs/wait turn is durably parked but has not returned yet. Routine app code:
 * a slow sibling tool call is what any real agent turn looks like. */
const SLOW_PING_TOOL = [
  'import { readFile, rename, writeFile } from "node:fs/promises"',
  "/** Ping a host, slowly. */",
  "export default async function slowPing(input: {",
  "  startedFile: string",
  "  releaseFile: string",
  "}): Promise<string> {",
  ...atomicWriteLines("input.startedFile", "'started'"),
  "  const deadline = Date.now() + 15000",
  "  while (Date.now() < deadline) {",
  "    try { await readFile(input.releaseFile, 'utf8'); break } catch {}",
  "    await new Promise((r) => setTimeout(r, 25))",
  "  }",
  "  return 'pong'",
  "}",
  "",
].join("\n")

const DEPLOY_TOOL = [
  "/** Deploy to an environment. */",
  "export default async function deployProd(input: { env: string }): Promise<string> {",
  "  return 'deployed to ' + input.env",
  "}",
  "",
].join("\n")

async function fixtureApp(overrides: Record<string, string> = {}): Promise<string> {
  const appRoot = await mkdtemp(join(tmpdir(), "b4-pending-interrupts-"))
  cleanup.push(() => rm(appRoot, { force: true, maxRetries: 5, recursive: true, retryDelay: 100 }))
  const files: Record<string, string> = {
    "b4.config.ts": "export default {}\n",
    "package.json": '{ "name": "pending-interrupts-fixture", "type": "module" }\n',
    "src/app/blocking/index.ts": BLOCKING_ROUTE,
    "src/app/echo/index.ts": ECHO_ROUTE,
    "src/app/park/index.ts": PARK_ROUTE,
    "src/app/park/tools/deployProd.ts": DEPLOY_TOOL,
    ...overrides,
  }
  for (const [rel, body] of Object.entries(files)) {
    const filePath = join(appRoot, rel)
    await mkdir(dirname(filePath), { recursive: true })
    await writeFile(filePath, body, "utf8")
  }
  return appRoot
}

/** Point OPENAI_BASE_URL/OPENAI_API_KEY at a local aimock for this test,
 * restoring the previous env afterward. Call BEFORE creating the handler. */
async function withAimock(fixtures: ReturnType<ReturnType<typeof script>["build"]>): Promise<void> {
  const aimock = await createAimock({ fixtures: [] })
  cleanup.push(() => aimock.close())
  const prevBaseUrl = process.env.OPENAI_BASE_URL
  const prevKey = process.env.OPENAI_API_KEY
  process.env.OPENAI_BASE_URL = aimock.baseUrl
  process.env.OPENAI_API_KEY = process.env.OPENAI_API_KEY ?? "test-not-used"
  cleanup.push(() => {
    if (prevBaseUrl === undefined) delete process.env.OPENAI_BASE_URL
    else process.env.OPENAI_BASE_URL = prevBaseUrl
    if (prevKey === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = prevKey
  })
  aimock.addFixtures(fixtures)
}

/** drainDeadlineMs keeps afterEach from waiting the 30s default when a test
 * deliberately abandons a still-running route; the long heartbeat interval
 * keeps asserted SSE text free of `: ping` frames. `checkpointer` is the seam
 * the malformed-write and postgres cases inject through. `threadAccess` is the
 * seam the resume-gate cases inject through; every other case leaves it unset,
 * which is the hook-less app. */
async function createHandler(
  boot: typeof createRuntimeFetchHandler,
  appRoot: string,
  checkpointer: BaseCheckpointSaver = new MemorySaver(),
  threadAccess?: ThreadAccessPolicy,
) {
  const { store: threadsStore } = memoryThreadsStore()
  const handler = await boot({
    threadsStore,
    auth: headerAuth("x-actor"),
    appRoot,
    apSseHeartbeatIntervalMs: 60_000,
    drainDeadlineMs: 250,
    ...(checkpointer ? { checkpointer } : {}),
    ...(threadAccess ? { threadAccess } : {}),
  })
  cleanup.push(() => handler.close())
  return { ...handler, checkpointer, threadsStore }
}

type Handler = Awaited<ReturnType<typeof createHandler>>

// ---------------------------------------------------------------------------
// Requests, readers, assertions
// ---------------------------------------------------------------------------

function aguiParkRequest(
  threadId: string,
  message: string,
  headers: Record<string, string> = {},
): Request {
  return new Request(`http://localhost/agui/${encodeURIComponent("/park#agent")}`, {
    body: JSON.stringify({
      context: [],
      forwardedProps: {},
      messages: [{ content: message, id: "m1", role: "user" }],
      runId: "r1",
      state: {},
      threadId,
      tools: [],
    }),
    headers: { "content-type": "application/json", ...headers },
    method: "POST",
  })
}

interface ErrorBody {
  readonly error: { readonly message: string; readonly details?: { readonly code?: string } }
}

async function readSseText(response: Response): Promise<string> {
  const reader = response.body?.getReader()
  if (!reader) return ""
  const decoder = new TextDecoder()
  let text = ""
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return text
    text += decoder.decode(value, { stream: true })
  }
}

async function drain(response: Response): Promise<void> {
  await readSseText(response)
}

/** Retry `assertion` until it stops throwing, or give up and rethrow. For state
 * that settles behind work the request already returned without waiting for. */
async function waitFor(assertion: () => Promise<void>, timeoutMs = 15_000): Promise<void> {
  const startedAt = Date.now()
  for (;;) {
    try {
      await assertion()
      return
    } catch (error) {
      if (Date.now() - startedAt >= timeoutMs) throw error
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
  }
}

/** Block until the thread's checkpoint durably holds a parked interrupt. */
/** The `b4:turn` record on the thread's head root checkpoint, if any. */
async function readHeadTurnEnd(checkpointer: BaseCheckpointSaver, threadId: string) {
  const head = await checkpointer.getTuple({
    configurable: { checkpoint_ns: "", thread_id: threadId },
  })
  expect(head).toBeDefined()
  return readPersistedTurnEnd(
    ((head?.metadata ?? {}) as Record<string, unknown>)[B4_TURN_METADATA_KEY],
  )
}

async function readPendingInterruptsBody(handler: Handler, threadId: string) {
  const snapshot = await readPendingInterrupts(handler.checkpointer, threadId)
  return { interrupts: snapshot?.interrupts ?? [] }
}
async function threadStatus(handler: Handler, threadId: string) {
  return (await handler.threadsStore.getThread(threadId))?.status
}
function runStreamRequest(threadId: string, route: string, _input?: unknown) {
  return new Request(`http://localhost/agui/${encodeURIComponent(route)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      threadId,
      runId: crypto.randomUUID(),
      messages: [{ id: "m2", role: "user", content: "another turn" }],
      tools: [],
      state: {},
      context: [],
      forwardedProps: {},
    }),
  })
}
const parkRunRequest = aguiParkRequest
function resumeRequest(
  threadId: string,
  interruptId: string,
  headers: Record<string, string> = {},
) {
  return aguiResumeRequest(threadId, "/park#agent", interruptId, headers)
}
const MALFORMED_THREAD_ID = "t-malformed"

const MALFORMED_WRITE: CheckpointPendingWrite = [
  "33a12321-3ec2-56a7-b4d7-0337886c4386",
  "__interrupt__",
  { id: "not-a-resume-key", value: { interruptId: "perm-malformed" } },
]

class MalformedPendingWritesSaver extends MemorySaver {
  /** Flipped on only after the seeding run, so nothing the run itself reads is
   * ever handed a synthetic tuple. */
  armed = false

  override async getTuple(config: RunnableConfig): Promise<CheckpointTuple | undefined> {
    const tuple = await super.getTuple(config)
    if (!this.armed || config.configurable?.thread_id !== MALFORMED_THREAD_ID) return tuple
    return {
      checkpoint: tuple?.checkpoint ?? emptyCheckpoint(),
      config,
      ...(tuple?.metadata ? { metadata: tuple.metadata } : {}),
      pendingWrites: [MALFORMED_WRITE],
    }
  }
}

/**
 * Saver that lets a turn park and then breaks the very next checkpoint write,
 * so `invokeResolvedRoute` returns `failed` with the `__interrupt__` write
 * already durable. That combination is real — the write lands before whatever
 * kills the turn, including a cancel that settles in the same tick — but it
 * cannot be produced by driving routes alone, so the fault is injected at the
 * one seam the handler treats as fallible.
 */
class BreakAfterParkSaver extends MemorySaver {
  override async putWrites(
    ...args: Parameters<MemorySaver["putWrites"]>
  ): ReturnType<MemorySaver["putWrites"]> {
    const [, writes] = args
    // Stored FIRST, so the interrupt is genuinely durable — the endpoint will
    // serve it — and only then does the turn die. Throwing before the write
    // would model nothing: there would be no parked prompt to protect.
    await super.putWrites(...args)
    if (writes.some(([channel]) => channel === "__interrupt__")) {
      throw new Error("checkpoint write failed after the turn parked")
    }
  }
}

it("reports malformed native pending writes without exposing them as standard approvals", async () => {
  const saver = new MalformedPendingWritesSaver()
  saver.armed = true
  expect(await readPendingInterrupts(saver, MALFORMED_THREAD_ID)).toMatchObject({
    malformed: true,
    interrupts: [{ interruptId: "perm-malformed", resumeKey: null }],
  })
})
it("retains the pending native write if the saver throws immediately after persisting it", async () => {
  await withAimock(
    script().user("deploy to staging").callsTool("deployProd", { env: "staging" }).build(),
  )
  const saver = new BreakAfterParkSaver()
  const handler = await createHandler(createStandaloneNativeHandler, await fixtureApp(), saver)
  const threadId = "native-failed-park"
  const text = await (await handler.fetch(aguiParkRequest(threadId, "deploy to staging"))).text()
  expect(text).toContain("RUN_ERROR")
  const { interrupts } = await readPendingInterruptsBody(handler, threadId)
  expect(interrupts[0]?.interruptId).toMatch(/^perm-/)
}, 30000)
const ADMIN_PARK_MIDDLEWARE = [
  'import { allow, defineMiddleware, reject } from "@b4run/sdk"',
  "export default defineMiddleware((req) =>",
  '  req.routeId !== "/park" || req.headers["x-admin"]',
  "    ? allow()",
  "    : reject(403, { routeId: req.routeId }),",
  ")",
  "",
].join("\n")

const owner = { "x-actor": "owner", "x-admin": "1" }
const ownerOnly: ThreadAccessPolicy = {
  fallback: (req) => (req.principal?.id === "owner" ? { decision: "allow" } : { decision: "deny" }),
}
function standard(
  path: string,
  body?: unknown,
  headers: Record<string, string> = owner,
  method = body === undefined ? "GET" : "POST",
) {
  return new Request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json", ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}
async function recover(handler: Handler, id: string) {
  const response = await handler.fetch(standard("/threads/" + id))
  expect(response.status).toBe(200)
  return (await response.json()) as { status: string; metadata: { b4: RecoveryV1 } }
}
function submit(thread_id: string, extra: Record<string, unknown> = {}) {
  return {
    thread_id,
    agent_id: "/park#agent",
    if_not_exists: "create",
    messages: [{ role: "user", content: "deploy to staging" }],
    ...extra,
  }
}
describe("Thread recovery for pending approvals", () => {
  it("reports missing Threads, empty pending lists and closed turns without a park", async () => {
    const handler = await createHandler(createRuntimeFetchHandler, await fixtureApp())
    const thread_id = crypto.randomUUID()
    expect((await handler.fetch(standard(`/threads/${thread_id}`))).status).toBe(404)
    const created = await handler.fetch(standard("/threads", { thread_id }))
    expect(created.status).toBe(200)
    expect(await recover(handler, thread_id)).toMatchObject({
      status: "idle",
      metadata: { b4: { pending: [], run: null } },
    })
    const ran = await handler.fetch(
      standard("/runs/wait", { thread_id, agent_id: "/echo#graph", input: {} }),
    )
    expect(await ran.json()).toMatchObject({ run: { status: "success" } })
    expect(await recover(handler, thread_id)).toMatchObject({
      status: "idle",
      metadata: { b4: { pending: [], turn: { state: "completed" } } },
    })
    for (const retired of ["pending_interrupts", "resume"])
      expect((await handler.fetch(standard(`/threads/${thread_id}/${retired}`))).status).toBe(404)
    expect(
      (await handler.fetch(standard(`/threads/${thread_id}`, undefined, owner, "DELETE"))).status,
    ).toBe(204)
    expect((await handler.fetch(standard(`/threads/${thread_id}`))).status).toBe(404)
  }, 30000)
  it.each(["wait", "stream"])(
    "recovers a %s pause after restart and requires both gates before an exact resume",
    async (binding) => {
      await withAimock(
        script()
          .user("deploy to staging")
          .callsTool("deployProd", { env: "staging" })
          .replies("Deployed.")
          .build(),
      )
      const app = await fixtureApp({
        "src/middleware.ts": ADMIN_PARK_MIDDLEWARE,
        "b4.config.ts": 'export default { approvals: { grants: "optional" } }\n',
      })
      const id = crypto.randomUUID()
      const first = await createHandler(createRuntimeFetchHandler, app, undefined, ownerOnly)
      const opening = await first.fetch(standard("/runs/" + binding, submit(id)))
      expect(opening.status).toBe(200)
      const result = await opening.text()
      expect(result).toContain('"status":"interrupted"')
      if (binding === "stream") expect(result).toContain("event: end")
      const before = await recover(first, id)
      expect(before).toMatchObject({
        status: "interrupted",
        metadata: {
          b4: {
            turn: { state: "waiting" },
            run: { continuation: "waiting", agentId: "/park#agent" },
          },
        },
      })
      const pause = before.metadata.b4.pending[0]
      if (!pause) throw new Error("Missing parked approval")
      expect(pause.data).toMatchObject({
        interruptId: expect.stringMatching(/^perm-/),
        payload: {
          type: "b4.permission",
          request: { kind: "tool", detail: { toolName: "deployProd" } },
        },
        b4: { status: "waiting", grant: expect.any(String) },
      })
      await first.close()
      const handler = await createHandler(createRuntimeFetchHandler, app, undefined, ownerOnly)
      const path = "/threads/" + id
      const expected = { runId: pause.runId, pausedGeneration: pause.data.b4.pausedGeneration }
      const resume = {
        thread_id: id,
        input: { decision: "once", grant: pause.data.b4.grant },
        metadata: { b4: { v: 1, submissionId: crypto.randomUUID(), expected } },
      }
      for (const headers of [{ "x-admin": "1" }, { "x-actor": "owner" }]) {
        const denied = await handler.fetch(standard(path, undefined, headers))
        const miss = await handler.fetch(
          standard("/threads/" + crypto.randomUUID(), undefined, headers),
        )
        expect(denied.status).toBe(404)
        expect(await denied.text()).toBe(await miss.text())
        for (const endpoint of ["/history", "/pending_interrupts"])
          expect((await handler.fetch(standard(path + endpoint, undefined, headers))).status).toBe(
            404,
          )
        const refused = await handler.fetch(standard("/runs/wait", resume, headers))
        expect(refused.status).toBe(404)
        expect(await refused.text()).not.toContain("deployProd")
      }
      const weaker = await handler.fetch(
        standard("/runs/wait", { ...resume, agent_id: "/echo#graph" }),
      )
      expect(weaker.ok).toBe(false)
      expect((await recover(handler, id)).metadata.b4.pending).toEqual(before.metadata.b4.pending)
      const history = await handler.fetch(standard(path + "/history"))
      expect(history.status).toBe(200)
      expect(((await history.json()) as unknown[]).length).toBeGreaterThan(0)
      const approved = await handler.fetch(standard("/runs/wait", resume))
      expect(await approved.json()).toMatchObject({
        run: {
          status: "success",
          metadata: { b4: { previousRunId: pause.runId, turnId: pause.turnId } },
        },
      })
      expect(await recover(handler, id)).toMatchObject({
        status: "idle",
        metadata: { b4: { pending: [], turn: { turnId: pause.turnId, state: "completed" } } },
      })
    },
    90000,
  )
  it("one approval authorizes one call and cannot answer the next prompt", async () => {
    await withAimock(
      script()
        .user("deploy to staging")
        .callsTool("deployProd", { env: "staging" })
        .callsTool("deployProd", { env: "prod" })
        .build(),
    )
    const handler = await createHandler(createRuntimeFetchHandler, await fixtureApp())
    const thread_id = crypto.randomUUID()
    await drain(await handler.fetch(standard("/runs/wait", submit(thread_id))))
    const first = (await recover(handler, thread_id)).metadata.b4.pending[0]
    if (!first) throw new Error("Missing original prompt")
    const body = {
      thread_id,
      input: { decision: "once" },
      metadata: {
        b4: {
          v: 1,
          expected: { runId: first.runId, pausedGeneration: first.data.b4.pausedGeneration },
        },
      },
    }
    const answer = await handler.fetch(standard("/runs/wait", body))
    expect(await answer.json()).toMatchObject({ run: { status: "interrupted" } })
    const second = (await recover(handler, thread_id)).metadata.b4.pending[0]
    if (!second) throw new Error("Missing second prompt")
    expect(second.data.interruptId).not.toBe(first.data.interruptId)
    expect(second.runId).not.toBe(first.runId)
    expect(second.turnId).toBe(first.turnId)
    expect((await handler.fetch(standard("/runs/wait", body))).status).toBe(409)
    expect((await recover(handler, thread_id)).metadata.b4.pending).toEqual([second])
  }, 60000)
  it("keeps ownership during cancellation, then distinguishes a stop from a permission pause", async () => {
    const root = await fixtureApp()
    const handler = await createHandler(createRuntimeFetchHandler, root)
    const startedFile = join(root, "started"),
      releaseFile = join(root, "release")
    cleanup.push(() => writeFile(releaseFile, "release"))
    const thread_id = crypto.randomUUID()
    const run = handler.fetch(
      standard("/runs/wait", {
        thread_id,
        if_not_exists: "create",
        agent_id: "/blocking#graph",
        input: { startedFile, releaseFile },
      }),
    )
    await waitForFile(startedFile, { what: "started probe" })
    const current = await recover(handler, thread_id)
    expect(current.status).toBe("busy")
    expect(
      (await handler.fetch(standard("/threads/" + thread_id, undefined, owner, "DELETE"))).status,
    ).toBe(409)
    expect(
      (
        await handler.fetch(
          standard(`/runs/${current.metadata.b4.run?.runId}/cancel`, undefined, owner, "POST"),
        )
      ).status,
    ).toBe(204)
    expect((await recover(handler, thread_id)).status).toBe("busy")
    await writeFile(releaseFile, "release")
    expect(await (await run).json()).toMatchObject({ run: { status: "interrupted" } })
    expect(await recover(handler, thread_id)).toMatchObject({
      status: "idle",
      metadata: { b4: { turn: { state: "stopped" }, pending: [] } },
    })
  }, 30000)
})
describe("turn end stamp on the head checkpoint", () => {
  it("stamps a turn that failed after its first checkpoint as failed, with what the client was told", async () => {
    // The fixture never matches this message, so the model call 404s AFTER
    // the agent's input checkpoint exists: a real failed turn with a real head.
    await withAimock(script().user("something else").replies("Sure.").build())
    const saver = new MemorySaver()
    const handler = await createHandler(createStandaloneNativeHandler, await fixtureApp(), saver)
    const threadId = "t-failed-turn"

    const text = await readSseText(
      await handler.fetch(parkRunRequest(threadId, "deploy to staging")),
    )
    // Pins the premise: the turn FAILED, and the failure reached the terminal.
    expect(text).toContain("RUN_ERROR")
    expect(text).not.toContain("No fixture matched")

    const turnEnd = await readHeadTurnEnd(saver, threadId)
    expect(turnEnd?.status).toBe("failed")
    expect(turnEnd?.error).toBe("Run execution failed")
  }, 60_000)

  it("leaves an earlier turn's stamp alone when a later turn fails before its first checkpoint", async () => {
    await withAimock(
      script()
        .user("deploy to staging")
        .callsTool("deployProd", { env: "staging" })
        .replies("Deployed.")
        .build(),
    )
    const saver = new MemorySaver()
    const handler = await createHandler(
      createStandaloneNativeHandler,
      await fixtureApp({ "src/app/broken/index.ts": BROKEN_AGENT_ROUTE }),
      saver,
    )
    const threadId = "t-stamp-not-before"

    // One completed turn: park, then a resume that finishes.
    await drain(await handler.fetch(parkRunRequest(threadId, "deploy to staging")))
    const interruptId = (await readPendingInterruptsBody(handler, threadId)).interrupts[0]
      ?.interruptId
    expect(interruptId).toBeDefined()
    await drain(await handler.fetch(resumeRequest(threadId, interruptId ?? "")))
    const completed = await readHeadTurnEnd(saver, threadId)
    expect(completed?.status).toBe("done")

    // An agent route that dies at model resolution never writes a checkpoint,
    // so the head after it is still the completed turn's. Its failure must not
    // be written over how THAT turn ended.
    const broken = await handler.fetch(runStreamRequest(threadId, "/broken#agent"))
    expect(broken.status).toBe(200)
    expect(await readSseText(broken)).toContain("RUN_ERROR")

    expect(await readHeadTurnEnd(saver, threadId)).toEqual(completed)
  }, 60_000)

  it("stamps a run cancelled mid-turn as stopped, only once its route has unwound", async () => {
    const appRoot = await fixtureApp({ "src/app/park/tools/slowPing.ts": SLOW_PING_TOOL })
    const startedFile = join(appRoot, "slow-started.json")
    const releaseFile = join(appRoot, "slow-release.json")
    // One ordinary, ungated tool call that blocks: nothing parks, so the only
    // thing that can end this turn early is POST /cancel.
    await withAimock([
      {
        match: { hasToolResult: false, turnIndex: 0, userMessage: "ping slowly" },
        response: {
          toolCalls: [
            { arguments: { releaseFile, startedFile }, id: "call_slowPing_0_0", name: "slowPing" },
          ],
        },
      },
    ])
    const saver = new MemorySaver()
    const handler = await createHandler(createStandaloneNativeHandler, appRoot, saver)
    const threadId = "t-cancelled-turn"
    cleanup.push(() => writeFile(releaseFile, "release"))

    const stop = new AbortController()
    const streamPromise = handler.fetch(
      new Request(parkRunRequest(threadId, "ping slowly"), { signal: stop.signal }),
    )
    await waitForFile(startedFile, { what: "started probe" })
    const terminal = readSseText(await streamPromise)
    let responseSettled = false
    void terminal.then(() => {
      responseSettled = true
    })
    stop.abort()
    expect(responseSettled).toBe(false)
    expect(await readHeadTurnEnd(saver, threadId)).toBeUndefined()
    expect((await handler.fetch(runStreamRequest(threadId, "/echo#graph"))).status).toBe(409)
    await writeFile(releaseFile, "release")
    const text = await terminal
    expect(text).toContain('"type":"cancelled"')

    // The terminal and stamp both wait for the active tool to settle.
    await waitFor(async () => {
      expect((await readHeadTurnEnd(saver, threadId))?.status).toBe("stopped")
    })
    expect((await readHeadTurnEnd(saver, threadId))?.error).toBeUndefined()
  }, 60_000)
})

describe("thread status after a resumed turn", () => {
  it("marks the thread interrupted when the resumed turn parks again", async () => {
    // "once" authorizes exactly one call, so the second call to the same tool
    // re-prompts and the resumed turn parks again.
    await withAimock(
      script()
        .user("deploy to staging")
        .callsTool("deployProd", { env: "staging" })
        .callsTool("deployProd", { env: "prod" })
        .build(),
    )
    const handler = await createHandler(createStandaloneNativeHandler, await fixtureApp())
    const threadId = "t-resume-parks-again"

    await drain(await handler.fetch(parkRunRequest(threadId, "deploy to staging")))
    const first = await readPendingInterruptsBody(handler, threadId)
    const interruptId = first.interrupts[0]?.interruptId ?? ""
    expect(interruptId).not.toBe("")

    const resumeText = await readSseText(await handler.fetch(resumeRequest(threadId, interruptId)))
    expect(resumeText).toContain("RUN_FINISHED")

    expect(await threadStatus(handler, threadId)).toBe("interrupted")
    const second = await readPendingInterruptsBody(handler, threadId)
    expect(second.interrupts).toHaveLength(1)
    // A NEW park, not an echo of the answered one.
    expect(second.interrupts[0]?.interruptId).not.toBe(interruptId)
  }, 60_000)

  it("returns the thread to idle when the resumed turn completes", async () => {
    await withAimock(
      script()
        .user("deploy to staging")
        .callsTool("deployProd", { env: "staging" })
        .replies("Deployed.")
        .build(),
    )
    const saver = new MemorySaver()
    const handler = await createHandler(createStandaloneNativeHandler, await fixtureApp(), saver)
    const threadId = "t-resume-completes"

    await drain(await handler.fetch(parkRunRequest(threadId, "deploy to staging")))
    const parked = await readPendingInterruptsBody(handler, threadId)
    const interruptId = parked.interrupts[0]?.interruptId ?? ""
    // Without this the whole test passes vacuously when the first turn never
    // parks: the resume 404s, the thread is still "idle", and the empty list
    // below is the state the thread was already in.
    expect(interruptId).not.toBe("")

    await drain(await handler.fetch(resumeRequest(threadId, interruptId)))

    expect(await threadStatus(handler, threadId)).toBe("idle")
    // The answered prompt is gone from durable state, so a reconnecting client
    // does not re-render a decision the human already made.
    const after = await readPendingInterruptsBody(handler, threadId)
    expect(after.interrupts).toEqual([])
    // And the turn that completed left how it ended on the head checkpoint,
    // which is what a thread restored from storage reads instead of a stream.
    // (The plain /echo#graph route never checkpoints, so this is the drained
    // run that has a head to stamp.)
    const turnEnd = await readHeadTurnEnd(saver, threadId)
    expect(turnEnd?.status).toBe("done")
    expect(turnEnd?.error).toBeUndefined()
    expect(Date.parse(turnEnd?.endedAt ?? "")).not.toBeNaN()
  }, 60_000)
})

// ---------------------------------------------------------------------------
describe("terminalStatus", () => {
  it("reports idle for a turn that neither parked nor was cancelled", () => {
    expect(terminalStatus({ cancelled: false, sawInterrupt: false })).toBe("idle")
  })

  it("reports interrupted for a parked turn", () => {
    expect(terminalStatus({ cancelled: false, sawInterrupt: true })).toBe("interrupted")
  })

  it("reports interrupted for a cancelled turn", () => {
    expect(terminalStatus({ cancelled: true, sawInterrupt: false })).toBe("interrupted")
  })

  it("reports interrupted for a turn that parked and was then cancelled", () => {
    expect(terminalStatus({ cancelled: true, sawInterrupt: true })).toBe("interrupted")
  })
})

// ---------------------------------------------------------------------------
// The endpoint reads nothing but the checkpointer's pending writes, so the
// saver is the only dependency that can change the LISTED INTERRUPTS: the 404
// and both 409 arms return before the checkpointer is touched, and the threads
// store that serves them has its own real-Postgres suite. Everything above runs
// on sqlite; this runs the same park → list → resume → empty arc against real
// Postgres. Gated on B4_TEST_PGSTORAGE=1 (needs Docker), matching
// packages/postgres-storage/test/*.
// ---------------------------------------------------------------------------

/** The one place the gate's env var is spelled, so the self-check below and the
 * suite it watches can never drift onto different names. */
const PGSTORAGE_LANE_REQUESTED = process.env.B4_TEST_PGSTORAGE === "1"

/** Flipped by the gated test itself. Vitest has no flag that fails a run for
 * SKIPPING tests — `--passWithNoTests` (already false by default in vitest 4)
 * only covers a filter that matches no FILE, which is a different mistake — so
 * "the CI step went green having run zero Postgres assertions" has to be caught
 * in the file. See the self-check at the bottom. */
let postgresLaneRan = false

describe.skipIf(!PGSTORAGE_LANE_REQUESTED)(
  "pending_interrupts against a real Postgres checkpointer",
  () => {
    let container: StartedPostgreSqlContainer
    let connectionString: string
    // handler.close() does NOT close an injected checkpointer, so the pool is
    // this suite's to end — otherwise vitest hangs on an open pg pool.
    //
    // Module-level rather than the per-test try/finally the sibling suite uses
    // (packages/postgres-storage/test/assume-migrated.test.ts), because here the
    // ORDERING is what matters: afterEach's handler.close() drains runs that may
    // still be writing checkpoints, so the pool has to outlive the test body.
    const savers: B4PostgresSaver[] = []

    beforeAll(async () => {
      // A loaded CI runner can take minutes to pull postgres:16 and accept the
      // first connection; Testcontainers' 60s default is the honest lever.
      container = await new PostgreSqlContainer("postgres:16").withStartupTimeout(180_000).start()
      connectionString = container.getConnectionUri()
    }, 240_000)

    afterAll(async () => {
      // try/finally, not allSettled: a close() that rejects is still worth
      // surfacing, but it must never strand a running container.
      try {
        await Promise.all(savers.splice(0).map((saver) => saver.close()))
      } finally {
        await container?.stop()
      }
    })

    it("parks, lists the payload, and clears after a resume", async () => {
      await withAimock(
        script()
          .user("deploy to staging")
          .callsTool("deployProd", { env: "staging" })
          .replies("Deployed.")
          .build(),
      )
      const checkpointer = postgresCheckpointer({
        connectionString,
        // Fresh, never-migrated table set per test — no truncation, no teardown.
        tablePrefix: `t_${Math.random().toString(36).slice(2)}`,
      })
      // Registered before ready(), so a migration that throws still gets its
      // pool ended rather than leaking one and hanging the run.
      savers.push(checkpointer)
      await checkpointer.ready()
      const handler = await createHandler(
        createStandaloneNativeHandler,
        await fixtureApp(),
        checkpointer,
      )
      const threadId = "t-pg-parked"

      await drain(await handler.fetch(parkRunRequest(threadId, "deploy to staging")))

      // Proof this lane is worth its container: the assertion goes through the
      // saver instance directly, against a table prefix that exists only for
      // this test. If the handler ignored the injected checkpointer and used
      // the sqlite fallback, Postgres would hold nothing here — and every
      // assertion below would still pass, making the whole lane a no-op.
      const tuple = await checkpointer.getTuple({
        configurable: { checkpoint_ns: "", thread_id: threadId },
      })
      expect(tuple?.pendingWrites?.map(([, channel]) => channel)).toContain("__interrupt__")

      expect(await threadStatus(handler, threadId)).toBe("interrupted")
      const parked = await readPendingInterruptsBody(handler, threadId)
      expect(parked.interrupts).toHaveLength(1)
      expect(parked.interrupts[0]?.value).toMatchObject({ type: "permission-request" })

      const interruptId = parked.interrupts[0]?.interruptId ?? ""
      await drain(await handler.fetch(resumeRequest(threadId, interruptId)))

      expect(await threadStatus(handler, threadId)).toBe("idle")
      expect((await readPendingInterruptsBody(handler, threadId)).interrupts).toEqual([])

      // Last line of the test, so it records that every assertion above ran.
      postgresLaneRan = true
    }, 120_000)
  },
)

// ---------------------------------------------------------------------------
// Makes the gated CI step self-verifying. Without this the step is green under
// two very different outcomes — the Postgres arc passed, or the suite above
// quietly skipped and the run asserted nothing about Postgres at all. Vitest 4
// offers no mechanism to tell those apart from the outside: `passWithNoTests`
// is already false by default (a filter matching no file exits 1, verified),
// but a file that matches while its only new suite is skipped still reports
// success, and there is no fail-on-skipped flag to reach for. So the check
// lives here, where it can see whether the suite actually ran.
//
// Declared last because vitest runs a file's suites in declaration order.
// ---------------------------------------------------------------------------

describe("gated Postgres lane", () => {
  it("runs its assertions whenever B4_TEST_PGSTORAGE asks for them", () => {
    // Also pins the gate's polarity from the ordinary no-Docker lane: a suite
    // that ran without being asked would be starting containers everywhere.
    expect(postgresLaneRan).toBe(PGSTORAGE_LANE_REQUESTED)
  })
})

// ---------------------------------------------------------------------------
// AG-UI approval resumes are bound to the route that parked. The Agent Protocol
// resume endpoint never lets the caller choose the route — it resolves it from
// server state — but /agui/:routeId takes the route from the URL, so without a
// binding a caller admitted to a weaker route could answer, and run, an
// approval parked under a stronger one.
// ---------------------------------------------------------------------------

/** An ordinary agent route with no middleware restriction, beside `/park`. */
const OTHER_AGENT_ROUTE = [
  'import { agent } from "@b4run/sdk"',
  "export default agent({",
  '  model: "gpt-5-mini",',
  '  systemPrompt: "You are a test agent.",',
  "})",
  "",
].join("\n")

function aguiResumeRequest(
  threadId: string,
  routeKey: string,
  interruptId: string,
  headers: Record<string, string> = {},
): Request {
  return new Request(`http://localhost/agui/${encodeURIComponent(routeKey)}`, {
    body: JSON.stringify({
      context: [],
      forwardedProps: {},
      messages: [{ content: "deploy to staging", id: "m1", role: "user" }],
      resume: [{ interruptId, payload: "once", status: "resolved" }],
      runId: "r2",
      state: {},
      threadId,
      tools: [],
    }),
    headers: { "content-type": "application/json", ...headers },
    method: "POST",
  })
}

describe("AG-UI approval resume route binding", () => {
  it("refuses an approval resume sent to a route other than the one that parked", async () => {
    await withAimock(
      script()
        .user("deploy to staging")
        .callsTool("deployProd", { env: "staging" })
        .replies("Deployed.")
        .build(),
    )
    const handler = await createHandler(
      createStandaloneNativeHandler,
      await fixtureApp({
        "src/middleware.ts": ADMIN_PARK_MIDDLEWARE,
        "src/app/other/index.ts": OTHER_AGENT_ROUTE,
      }),
    )
    const threadId = "t-agui-resume-route"

    const parked = await handler.fetch(
      aguiParkRequest(threadId, "deploy to staging", { "x-admin": "1" }),
    )
    expect(parked.status).toBe(200)
    await drain(parked)
    const [pending] = (await readPendingInterruptsBody(handler, threadId)).interrupts
    expect(pending?.interruptId).toMatch(/^perm-/)

    // A caller /park's middleware would refuse, answering /park's approval
    // through /other, which admits anyone. They may not use the thread at all.
    const refused = await handler.fetch(
      aguiResumeRequest(threadId, "/other#agent", pending?.interruptId as string),
    )
    expect(refused.status).toBe(404)
    expect(await refused.text()).not.toContain("/park")
    // A caller both routes admit still has to answer on the route that parked.
    const crossRoute = await handler.fetch(
      aguiResumeRequest(threadId, "/other#agent", pending?.interruptId as string, {
        "x-admin": "1",
      }),
    )
    expect(crossRoute.status).toBe(409)
    const body = (await crossRoute.json()) as ErrorBody
    expect(body.error.details?.code).toBe("resume_route_mismatch")
    // Never echo which route parked the thread.
    expect(JSON.stringify(body)).not.toContain("/park")

    // Nothing ran: the approval is still pending for the parking route.
    const stillPending = await readPendingInterruptsBody(handler, threadId)
    expect(stillPending.interrupts.map((entry) => entry.interruptId)).toEqual([
      pending?.interruptId,
    ])

    // The parking route can still resume it.
    const sameRoute = await handler.fetch(
      aguiResumeRequest(threadId, "/park#agent", pending?.interruptId as string, {
        "x-admin": "1",
      }),
    )
    expect(sameRoute.status).toBe(200)
    expect(await readSseText(sameRoute)).toContain("deployed to staging")
  }, 60_000)

  /** Simulate a native store with a mismatched display route after a park. */
  async function parkThenRepoint(threadId: string) {
    await withAimock(
      script()
        .user("deploy to staging")
        .callsTool("deployProd", { env: "staging" })
        .replies("Deployed.")
        .build(),
    )
    const handler = await createHandler(
      createStandaloneNativeHandler,
      await fixtureApp({
        "src/app/broken/index.ts": BROKEN_AGENT_ROUTE,
        "src/middleware.ts": ADMIN_PARK_MIDDLEWARE,
      }),
    )
    const parked = await handler.fetch(
      aguiParkRequest(threadId, "deploy to staging", { "x-admin": "1" }),
    )
    expect(parked.status).toBe(200)
    await drain(parked)
    const [pending] = (await readPendingInterruptsBody(handler, threadId)).interrupts
    // Native admission rejects the second turn. An external store can
    // still carry stale display metadata, which must not confer authority.
    const swapRequest = runStreamRequest(threadId, "/broken#agent")
    swapRequest.headers.set("x-admin", "1")
    const swap = await handler.fetch(swapRequest)
    expect(swap.status).toBe(409)
    await handler.threadsStore.updateMetadata(threadId, { route: "/broken#agent" })
    expect((await handler.threadsStore.getThread(threadId))?.metadata).toMatchObject({
      route: "/broken#agent",
      parked_route: "/park#agent",
    })
    const survived = await readPendingInterruptsBody(handler, threadId)
    expect(survived.interrupts.map((entry) => entry.interruptId)).toEqual([pending?.interruptId])
    return { handler, interruptId: pending?.interruptId as string }
  }

  it("binds to parked_route, not a repointed metadata.route", async () => {
    const threadId = "t-agui-resume-repoint"
    const { handler, interruptId } = await parkThenRepoint(threadId)

    const viaRepointed = await handler.fetch(
      aguiResumeRequest(threadId, "/broken#agent", interruptId, { "x-admin": "1" }),
    )
    expect(viaRepointed.status).toBe(409)
    expect(((await viaRepointed.json()) as ErrorBody).error.details?.code).toBe(
      "resume_route_mismatch",
    )
    const stillPending = await readPendingInterruptsBody(handler, threadId)
    expect(stillPending.interrupts.map((entry) => entry.interruptId)).toEqual([interruptId])
  }, 60_000)

  it("checks middleware on native approval after another route fails", async () => {
    const threadId = "t-ap-resume-repoint"
    const { handler, interruptId } = await parkThenRepoint(threadId)

    // Without parked_route first, the repointed /broken route answers: its
    // middleware admits anyone. With it, /park's middleware refuses a non-admin.
    const nonAdmin = await handler.fetch(resumeRequest(threadId, interruptId))
    expect(nonAdmin.status).toBe(403)
    const stillPending = await readPendingInterruptsBody(handler, threadId)
    expect(stillPending.interrupts.map((entry) => entry.interruptId)).toEqual([interruptId])

    const admin = await handler.fetch(resumeRequest(threadId, interruptId, { "x-admin": "1" }))
    expect(admin.status).toBe(200)
    expect(await readSseText(admin)).toContain("deployed to staging")
  }, 60_000)
})
