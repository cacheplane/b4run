import { createServer } from "node:http"
import type { Run } from "@b4run/sdk/agent-protocol"
import { emptyCheckpoint } from "@langchain/langgraph-checkpoint"
import { afterEach, expect, it, vi } from "vitest"
import { setRequestPrincipal } from "../src/lib/dev/auth.ts"
import { toWebRequest, writeNodeResponse } from "../src/lib/dev/node-web-adapter.ts"
import { protocolErrorResponse } from "../src/lib/dev/protocol/errors.ts"
import { restRunStream, waitForRun } from "../src/lib/dev/protocol/rest-run-stream.ts"
import { handleRunRoutes, type ProtocolRunService } from "../src/lib/dev/protocol/routes-runs.ts"
import { openSubscription } from "../src/lib/dev/protocol/subscriptions.ts"
import { createRuntimeCheckpointSaver } from "../src/lib/runtime/checkpoint-saver.ts"
import {
  createExecutionHost,
  type ExecutionHostOptions,
  settleExecution,
} from "../src/lib/runtime/executor.ts"
import { createPermissionService, parkPermissions } from "../src/lib/runtime/permissions.ts"
import { runtimeStorageRegistration } from "../src/lib/runtime/storage-host.ts"
import { createProtocolThreadService } from "../src/lib/runtime/thread-resources.ts"
import { body, fixture, threadId, token } from "./fixtures/protocol-admission.ts"

const close: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of close.splice(0).reverse()) await cleanup()
})

async function setup(
  invoke: ExecutionHostOptions["invoke"] = async () => ({
    values: { output: 42 },
  }),
) {
  const f = await fixture()
  close.push(() => f.close())
  const permissions = createPermissionService(f.authority)
  let calls = 0
  const execution = createExecutionHost({
    ...f.authority,
    admission: f.service,
    permissions,
    async invoke(ctx) {
      calls++
      return invoke(ctx)
    },
  })
  close.push(() => execution.close({ drainMs: 100 }))
  const service: ProtocolRunService = {
    ...f.authority,
    admission: f.service,
    permissions,
    execution,
    backgroundRuns: true,
    continueAfterDisconnect: true,
  }
  async function route(request: Request) {
    setRequestPrincipal(request, { id: "alice" })
    try {
      return (
        (await handleRunRoutes(request, new URL(request.url), service)) ??
        new Response(null, { status: 404 })
      )
    } catch (error) {
      return protocolErrorResponse(error)
    }
  }
  const call = (path: string, value?: unknown, method = value === undefined ? "GET" : "POST") =>
    route(
      new Request("http://local" + path, {
        method,
        ...(value === undefined
          ? {}
          : {
              headers: { "content-type": "application/json" },
              body: JSON.stringify(value),
            }),
      }),
    )
  async function node() {
    const server = createServer(async (req, res) => {
      await writeNodeResponse(res, await route(toWebRequest(req, res)))
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    close.push(async () => {
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    })
    const address = server.address()
    if (!address || typeof address === "string") throw new Error("Missing listener")
    return `http://127.0.0.1:${address.port}`
  }
  return { f, service, execution, call, node, count: () => calls }
}

const keep = () => body({ thread_id: threadId, if_not_exists: "create" })
const lookup = {
  metadata: { "b4.submissionId": token, "b4.submissionKind": "b4" },
}

it("returns durable acceptance and exact lookup without replaying a Run", async () => {
  const s = await setup()
  const accepted = await s.call("/runs", keep())
  expect(accepted.status).toBe(200)
  const run = (await accepted.json()) as Run
  expect(run).toMatchObject({
    status: "pending",
    if_not_exists: "create",
    on_completion: "keep",
    on_disconnect: "cancel",
    stream_mode: "values",
    metadata: { b4: { phase: "accepted", submissionId: token } },
  })
  const id = "/runs/" + run.run_id
  expect(await (await s.call("/runs", keep())).json()).toEqual(run)
  expect(await (await s.call(id)).json()).toEqual(run)
  expect(await (await s.call("/runs/search", lookup)).json()).toMatchObject([
    {
      run_id: run.run_id,
      metadata: {
        b4: { lookup: { state: "accepted", receipt: { runId: run.run_id } } },
      },
    },
  ])
  expect((await s.call(id, undefined, "DELETE")).status).toBe(409)
  expect(s.count()).toBe(0)
  await s.execution.tick()
  await s.execution.idle()
  expect(await (await s.call(id + "/wait")).json()).toMatchObject({
    run: { run_id: run.run_id, status: "success" },
    values: { output: 42 },
  })
  const events = await (await s.call(id + "/stream")).text()
  expect(events.match(/^event: .+$/gm)).toEqual(["event: metadata", "event: end"])
  expect((await s.call(id, undefined, "DELETE")).status).toBe(204)
  expect((await s.call(id)).status).toBe(404)
  expect(await (await s.call("/runs/search", lookup)).json()).toMatchObject({
    code: "submission_target_gone",
  })
  expect(s.count()).toBe(1)
})

it("validates the full request before accepting or dispatching", async () => {
  const s = await setup()
  for (const invalid of [
    { stream_mode: "events" },
    { webhook: "not a url" },
    { webhook: "https://example.org/callback" },
    { config: { configurable: { thread_id: threadId } } },
    { on_completion: "ignore" },
    { messages: [{ role: "human", content: "wrong" }] },
    { route: "/chat#agent" },
  ]) {
    const response = await s.call("/runs", body(invalid))
    expect(response.status).toBe(422)
    expect(await response.json()).toMatchObject({
      code: expect.any(String),
      message: expect.any(String),
    })
  }
  expect((await s.call("/runs", body({ thread_id: threadId }))).status).toBe(404)
  Object.assign(s.service, {
    backgroundRuns: false,
    continueAfterDisconnect: false,
  })
  expect((await s.call("/runs", body())).status).toBe(422)
  expect((await s.call("/runs/stream", body({ on_disconnect: "continue" }))).status).toBe(422)
  expect((await s.call("/threads/" + threadId + "/runs/wait", {})).status).toBe(404)
  expect(await (await s.call("/runs/search", {})).json()).toEqual([])
  await s.execution.tick()
  expect(s.count()).toBe(0)
})

it("supports tokenless temporary Runs and rechecks retained result authority", async () => {
  const s = await setup()
  await s.execution.start()
  const result = (await (await s.call("/runs/wait", { input: 0 })).json()) as {
    run: Run
  }
  expect(result).toMatchObject({
    values: { output: 42 },
    run: { on_completion: "delete", status: "success" },
  })
  await s.execution.idle()
  const id = "/runs/" + result.run.run_id
  expect(await (await s.call(id + "/wait")).json()).toEqual(result)
  s.f.removeOriginalAgent()
  for (const suffix of ["", "/wait", "/stream"])
    expect((await s.call(id + suffix)).status).toBe(404)
  expect(s.count()).toBe(1)
}, 20_000)

it.each([
  { label: "default", requested: undefined, expected: ["values", "values", "values"] },
  { label: "updates", requested: "updates", expected: ["updates", "updates"] },
  {
    label: "both",
    requested: ["updates", "values"],
    expected: ["updates", "values", "updates", "values", "values"],
  },
])(
  "publishes $label modes from committed public checkpoints only",
  async ({ requested, expected }) => {
    const s = await setup(async ({ store, run }) => {
      const saver = createRuntimeCheckpointSaver({
        store,
        runId: run.run.run_id,
        namespace: [],
        publicStateFields: ["count", "fixed", "_private"],
      })
      let config: Parameters<typeof saver.put>[0] = {
        configurable: { thread_id: run.run.thread_id, checkpoint_ns: "" },
      }
      for (const [step, count] of [1, 2, 2].entries()) {
        const cp = emptyCheckpoint()
        cp.channel_values = {
          count,
          fixed: { label: "stable" },
          _private: "internal",
          hidden: "secret",
        }
        config = await saver.put(config, cp, { source: "loop", step, parents: {} }, {})
      }
      return { values: { count: 2, fixed: { label: "stable" } } }
    })
    const response = await s.call("/runs/stream", {
      ...keep(),
      ...(requested ? { stream_mode: requested } : {}),
    })
    await s.execution.tick()
    await s.execution.idle()
    const text = await response.text()
    expect(text).not.toMatch(/_private|internal|hidden|secret/)
    const frames = text
      .trim()
      .split("\n\n")
      .map((frame) => {
        const [mode, data] = frame.split("event: ")[1]?.split("\ndata: ") ?? []
        return { mode, data: JSON.parse(data ?? "null") }
      })
    expect(frames.map((f) => f.mode)).toEqual(["metadata", ...expected, "end"])
    if (requested)
      expect(frames.filter((f) => f.mode === "updates").map((f) => f.data)).toEqual([
        { namespace: [], values: { count: 1, fixed: { label: "stable" } } },
        { namespace: [], values: { count: 2 } },
      ])
  },
)

it("deletes an independent retained result and keeps the submission spent", async () => {
  const s = await setup()
  const run = (await (await s.call("/runs", body())).json()) as Run
  await s.execution.tick()
  await s.execution.idle()
  const id = `/runs/${run.run_id}`
  expect((await s.call(id)).status).toBe(200)
  s.f.removeAgent("/chat#agent")
  expect((await s.call(id, undefined, "DELETE")).status).toBe(404)
  s.f.restoreAgent("/chat#agent")
  expect((await s.call(id, undefined, "DELETE")).status).toBe(204)
  for (const suffix of ["", "/wait", "/stream"])
    expect((await s.call(id + suffix)).status).toBe(404)
  expect((await s.call(id, undefined, "DELETE")).status).toBe(404)
  expect(await (await s.call("/runs/search", {})).json()).toEqual([])
  for (const response of [await s.call("/runs/search", lookup), await s.call("/runs", body())]) {
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: "submission_target_gone" })
  }
  expect(s.count()).toBe(1)
})

it("preserves the original receipt deadline after deleting a delayed temporary result", async () => {
  const f = await fixture(undefined, undefined, {
    async prepareTemporaryCleanup(scope) {
      vi.useFakeTimers({ toFake: ["Date"] })
      vi.setSystemTime(Date.now() + 3600_000)
      return { kind: "none", ...scope }
    },
  })
  close.push(() => f.close())
  const host = createExecutionHost({ ...f.authority, invoke: async () => ({}) })
  close.push(() => host.close())
  try {
    const { threadId, runId } = await f.admit()
    const receiptId = (await f.snapshot(threadId)).receipts[0]?.receiptId
    await host.tick()
    await host.idle()
    const storage = runtimeStorageRegistration(f.storage)
    const temporary = storage.temporary
    const retained = await temporary?.readRun(runId)
    if (
      !receiptId ||
      !temporary?.deleteRun ||
      !temporary.expire ||
      !retained?.record.metadata.settledAt
    )
      throw new Error("Missing retained settlement")
    const deadline = Date.parse(retained.record.metadata.settledAt) + 7 * 24 * 3600_000
    const operation = () => temporary.readOperation({ ...retained.scope, receiptId })
    expect(deadline).toBeLessThan(Date.parse(retained.retainedUntil))
    expect(await temporary.deleteRun({ ...retained.scope, runId })).toBe(true)
    expect(await storage.findRun?.(runId)).toBeUndefined()
    expect(await operation()).toMatchObject({
      run: undefined,
      receiptExpiresAt: deadline,
      receipt: { state: "accepted" },
    })
    await expect(f.admit()).rejects.toMatchObject({ code: "submission_target_gone" })
    vi.setSystemTime(deadline)
    await temporary.expire(new Date().toISOString())
    vi.setSystemTime(deadline - 1)
    expect(await operation()).toMatchObject({ run: undefined, receipt: { state: "spent" } })
    await expect(f.admit()).rejects.toMatchObject({ code: "receipt_expired" })
    await expect(f.lookup()).rejects.toMatchObject({ code: "submission_target_gone" })
  } finally {
    vi.useRealTimers()
  }
}, 30_000)

it("rechecks inherited Agent authority in ordinary retained Run searches", async () => {
  const s = await setup()
  const run = (await (await s.call("/runs", body())).json()) as Run
  if (!run.thread_id) throw new Error("Missing Thread")
  await (await s.f.store(run.thread_id)).transaction(async (tx) => {
    const row = await tx.thread.get()
    if (!row) throw new Error("Missing Thread")
    await tx.thread.put({
      ...row,
      protectedMetadata: { ...row.protectedMetadata, inheritedAgents: ["/other#agent"] },
    })
  })
  await s.execution.tick()
  await s.execution.idle()
  expect(await (await s.call("/runs/search", {})).json()).toHaveLength(1)
  s.f.removeAgent("/other#agent")
  expect(await (await s.call("/runs/search", {})).json()).toEqual([])
  expect(await (await s.call("/runs/search", lookup)).json()).toEqual([])
})

it.each(["temporary", "kept"])(
  "frames selected committed modes after %s Thread settlement and refuses ownership on stream retry",
  async (kind) => {
    const s = await setup(async ({ store, run }) => {
      await store.transaction(async (tx) => {
        for (const event of [
          {
            type: "event",
            method: "updates",
            params: {
              namespace: [],
              timestamp: 1,
              data: { node: "step", values: { count: 1 } },
            },
          },
          {
            type: "event",
            method: "custom",
            params: {
              namespace: [],
              timestamp: 2,
              data: { name: "news", payload: "雪" },
            },
          },
          {
            type: "event",
            method: "tools",
            params: {
              namespace: [],
              timestamp: 3,
              data: {
                event: "tool-finished",
                toolCallId: "call",
                toolName: "readFile",
                output: "hello",
              },
            },
          },
        ] as const)
          await tx.journal.append({
            namespace: [],
            ownerRunId: run.run.run_id,
            event,
          })
      })
      return { values: { count: 1 } }
    })
    const value = {
      ...(kind === "temporary" ? body() : keep()),
      stream_mode: ["messages", "updates", "custom", "values"],
    }
    const response = await s.call("/runs/stream", value)
    const retry = await s.call("/runs/stream", value)
    expect(retry.status).toBe(409)
    expect(await retry.json()).toMatchObject({
      metadata: { b4: { receipt: { replayed: true } } },
    })
    await s.execution.tick()
    await s.execution.idle()
    const events = await response.text()
    expect(events.match(/^event: .+$/gm)).toEqual([
      "event: metadata",
      "event: messages",
      "event: updates",
      "event: custom",
      "event: custom",
      "event: values",
      "event: end",
    ])
    expect(events).toContain('"content":"hello"')
    expect(events).toContain('"payload":"雪"')
    expect(events).toContain(
      '"name":"tool_result","payload":{"id":"call","name":"readFile","output":"hello"}',
    )
    expect(events).toContain("id: ")
    expect(s.count()).toBe(1)
  },
)

it("rejects invalid and unsupported cancellation before exact interruption", async () => {
  const s = await setup()
  const run = (await (await s.call("/runs", keep())).json()) as Run
  const path = "/runs/" + run.run_id
  for (const query of ["?action=invalid", "?wait=yes", "?wait=true&wait=false", "?run_id=x"])
    expect((await s.call(path + "/cancel" + query, undefined, "POST")).status).toBe(
      query.includes("&") ? 400 : 422,
    )
  expect((await s.call(path + "/cancel", {}, "POST")).status).toBe(400)
  expect((await s.call(path + "/cancel", undefined, "POST")).status).toBe(204)
  await s.execution.tick()
  await s.execution.idle()
  expect(await (await s.call(path)).json()).toMatchObject({
    status: "interrupted",
    metadata: { b4: { reason: "user_stop" } },
  })
  expect(s.count()).toBe(0)
})

it("stops polling a disconnected passive wait without stopping its Run", async () => {
  const s = await setup()
  const accepted = await s.call("/runs", keep())
  const run = (await accepted.json()) as Run
  const client = new AbortController()
  const request = new Request("http://local/runs/" + run.run_id + "/wait", {
    signal: client.signal,
  })
  setRequestPrincipal(request, { id: "alice" })
  const waiting = waitForRun(s.service, request, run.run_id)
  client.abort()
  await expect(waiting).rejects.toMatchObject({ name: "AbortError" })
  await s.execution.tick()
  await s.execution.idle()
  expect(await (await s.call("/runs/" + run.run_id)).json()).toMatchObject({ status: "success" })
})

it("wait observes the release of the settled segment before admitting its successor", async () => {
  const terminal = deferred(),
    unwind = deferred()
  const s = await setup(async ({ run, store }) => {
    await store.transaction((tx) =>
      settleExecution(tx, run.run.run_id, { status: "success", reason: "completed" }),
    )
    terminal.resolve()
    await unwind.promise
    return {}
  })
  close.push(async () => unwind.resolve())
  const accepted = await s.call("/runs", keep())
  const run = (await accepted.json()) as Run
  await s.execution.tick()
  await terminal.promise
  const lookup = vi.spyOn(runtimeStorageRegistration(s.f.storage), "findRun")
  let returned = false
  const waiting = s.call(`/runs/${run.run_id}/wait`).then((response) => {
    returned = true
    return response
  })
  try {
    await vi.waitFor(() => expect(returned || lookup.mock.calls.length > 1).toBe(true), {
      timeout: 5000,
    })
    expect(returned).toBe(false)
  } finally {
    lookup.mockRestore()
    unwind.resolve()
  }
  expect(await (await waiting).json()).toMatchObject({ run: { status: "success" } })
  const successor = await s.call("/runs", { thread_id: threadId, input: { messages: [] } })
  expect(successor.status).toBe(200)
}, 20000)

it.each(["keep", "delete"] as const)(
  "wait settles at a permission park and input resumes exactly once (%s)",
  async (completion) => {
    const s = await setup(async ({ store, run }) => {
      if (!run.metadata.previousRunId)
        await store.transaction((tx) =>
          parkPermissions(tx, run.run.run_id, [
            {
              interruptId: "approval",
              namespace: [],
              request: {
                kind: "tool",
                detail: { toolName: "example", suggestedPattern: "example" },
              },
              protectedProposal: { id: "approval" },
            },
          ]),
        )
      return { values: { completed: true } }
    })
    await s.execution.start()
    const initialBody = { ...keep(), on_completion: completion }
    const initial = (await (await s.call("/runs/wait", initialBody)).json()) as {
      run: Run
    }
    expect(initial.run.status).toBe("interrupted")
    await s.execution.idle()
    expect(await (await s.call("/runs/wait", initialBody)).json()).toEqual(initial)
    const resume = {
      thread_id: threadId,
      input: { decision: "once" },
      metadata: { b4: { v: 1, submissionId: crypto.randomUUID() } },
    }
    const result = await (await s.call("/runs/wait", resume)).json()
    expect(result).toMatchObject({
      run: {
        status: "success",
        metadata: { b4: { previousRunId: initial.run.run_id } },
      },
    })
    await s.execution.idle()
    if (completion === "delete") {
      expect(await runtimeStorageRegistration(s.f.storage).readThread(threadId)).toBeUndefined()
      const changed = await s.call("/runs/wait", { ...resume, input: { decision: "deny" } })
      expect(await changed.json()).toMatchObject({ code: "submission_conflict" })
    }
    expect(await (await s.call("/runs/wait", resume)).json()).toEqual(result)
    if (completion === "delete") {
      vi.useFakeTimers({ toFake: ["Date"] })
      try {
        vi.setSystemTime(Date.now() + 8 * 86400_000)
        const expired = await s.call("/runs/wait", resume)
        expect(await expired.json()).toMatchObject({ code: "receipt_expired" })
        s.f.deny()
        expect((await s.call("/runs/wait", resume)).status).toBe(404)
      } finally {
        vi.useRealTimers()
      }
    }
    expect(s.count()).toBe(2)
  },
  20_000,
)

it("a resumed stream owns a fresh control and drains before accepting a successor", async () => {
  const entered = deferred(),
    held = deferred()
  const s = await setup(async ({ store, run, stopSignal }) => {
    if (!run.metadata.previousRunId)
      await store.transaction((tx) =>
        parkPermissions(tx, run.run.run_id, [
          {
            interruptId: "approval",
            namespace: [],
            request: {
              kind: "tool",
              detail: { toolName: "example", suggestedPattern: "example" },
            },
            protectedProposal: { id: "approval" },
          },
        ]),
      )
    else {
      entered.resolve()
      await held.promise
      stopSignal.throwIfAborted()
    }
    return { values: { completed: true } }
  })
  close.push(async () => held.resolve())
  Object.assign(s.service, { apSseHeartbeatIntervalMs: 10 })
  await s.execution.start()
  const initial = (await (await s.call("/runs/wait", keep())).json()) as {
    run: Run
  }
  expect(initial.run.status).toBe("interrupted")
  await s.execution.idle()
  expect(await (await s.call("/runs/wait", keep())).json()).toEqual(initial)
  const resume = {
    thread_id: threadId,
    input: { decision: "once" },
    metadata: { b4: { v: 1, submissionId: crypto.randomUUID() } },
  }
  const response = await s.call("/runs/stream", resume)
  const reader = response.body?.getReader()
  if (!reader) throw new Error("missing resumed stream")
  const metadata = new TextDecoder().decode((await reader.read()).value)
  expect(metadata).toContain("event: metadata")
  const { run } = JSON.parse(metadata.split("data: ")[1] ?? "")
  expect(run.run_id).not.toBe(initial.run.run_id)
  expect(run.metadata.b4.previousRunId).toBe(initial.run.run_id)
  await entered.promise
  expect(new TextDecoder().decode((await reader.read()).value)).toBe(": ping\n\n")
  expect((await s.call("/runs/" + run.run_id + "/cancel", undefined, "POST")).status).toBe(204)
  expect((await s.call("/runs", { thread_id: threadId, input: { messages: [] } })).status).toBe(409)
  held.resolve()
  let events = ""
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    events += new TextDecoder().decode(value)
  }
  expect(events).toContain("event: end")
  expect(events).toContain('"reason":"user_stop"')
  expect(await (await s.call("/runs/wait", resume)).json()).toMatchObject({
    run: { status: "interrupted" },
  })
  expect(s.count()).toBe(2)
}, 20_000)

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { resolve, promise }
}

it("a reduced execution owner observes another host's exact cancellation without a queue scan", async () => {
  const entered = deferred()
  const finish = deferred()
  const s = await setup(async ({ stopSignal }) => {
    entered.resolve()
    await Promise.race([
      finish.promise,
      new Promise<void>((resolve) =>
        stopSignal.addEventListener("abort", () => resolve(), { once: true }),
      ),
    ])
    stopSignal.throwIfAborted()
    return { values: {} }
  })
  const peer = createExecutionHost({
    ...s.f.authority,
    async invoke() {
      throw new Error("The control host must not run work")
    },
  })
  close.push(
    () => peer.close(),
    async () => finish.resolve(),
  )
  const accepted = await s.service.admission.admit(s.f.request(), keep())
  await s.execution.tick(accepted)
  await entered.promise
  await peer.cancel(s.f.request(), threadId, accepted.runId, { wait: false })
  try {
    await vi.waitFor(
      async () => {
        const response = await s.call("/runs/" + accepted.runId)
        expect(await response.json()).toMatchObject({
          status: "interrupted",
          metadata: { b4: { reason: "user_stop" } },
        })
      },
      { timeout: 4000 },
    )
  } finally {
    finish.resolve()
  }
  await s.execution.idle()
  expect(s.count()).toBe(1)
}, 10_000)

it.each(["cancel", "continue"] as const)(
  "Node HTTP passive join and owning disconnect (%s)",
  async (on_disconnect) => {
    const finish = deferred()
    const started = deferred()
    const s = await setup(async ({ stopSignal }) => {
      started.resolve()
      await Promise.race([
        finish.promise,
        new Promise<void>((resolve) =>
          stopSignal.addEventListener("abort", () => resolve(), { once: true }),
        ),
      ])
      stopSignal.throwIfAborted()
      return { values: { done: true } }
    })
    const base = await s.node()
    await s.execution.start()
    const owned = await fetch(base + "/runs/stream", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...keep(), on_disconnect }),
    })
    try {
      expect(owned.status).toBe(200)
      await started.promise
      const [run] = await s.f.lookup()
      if (!run) throw new Error("Missing accepted Run")
      const url = base + "/runs/" + run.run_id
      const passive = await fetch(url + "/stream")
      expect(passive.status).toBe(200)
      await passive.body?.cancel()
      expect(await (await fetch(url)).json()).toMatchObject({
        status: "pending",
      })
      await owned.body?.cancel()
      if (on_disconnect === "continue") finish.resolve()
      await expect
        .poll(async () => ((await (await fetch(url)).json()) as Run).status, {
          timeout: 5000,
        })
        .toBe(on_disconnect === "cancel" ? "interrupted" : "success")
      expect(s.count()).toBe(1)
    } finally {
      finish.resolve()
    }
  },
  20_000,
)

it("backs a waiting rollback with the same durable job as direct executor cancellation", async () => {
  const s = await setup()
  const run = (await (await s.call("/runs", keep())).json()) as Run
  const path = `/runs/${run.run_id}`
  expect((await s.call(`${path}/cancel?action=rollback&wait=true`, undefined, "POST")).status).toBe(
    204,
  )
  expect((await s.call(path)).status).toBe(404)
  expect(await (await s.call("/runs/search", lookup)).json()).toMatchObject({
    code: "submission_target_gone",
  })
  expect(s.count()).toBe(0)
})

it("streams a new Run from admission after earlier Runs have left raw replay", async () => {
  const s = await setup()
  expect((await s.call("/runs", keep())).status).toBe(200)
  await s.execution.tick()
  await s.execution.idle()
  const store = await s.f.store(threadId)
  await store.transaction((tx) => tx.retain!(new Date(Date.now() + 25 * 3600_000).toISOString()))
  expect(await store.transaction((tx) => tx.journal.read(0))).toEqual([])
  const response = await s.call("/runs/stream", { thread_id: threadId })
  expect(response.status).toBe(200)
  await s.execution.tick()
  await s.execution.idle()
  expect((await response.text()).match(/^event: .+$/gm)).toEqual([
    "event: metadata",
    "event: values",
    "event: end",
  ])
})

it("reports creation replay expiry with its receipt instead of silently jumping to a new tail", async () => {
  const s = await setup()
  const request = s.f.request()
  const accepted = await s.f.service.admitRestCreation(request, {
    ...keep(),
    on_disconnect: "continue",
  })
  const store = await s.f.store(threadId)
  await store.transaction(async (tx) => {
    await tx.retain!(new Date(Date.now() + 25 * 3600_000).toISOString())
    await tx.journal.append({
      namespace: [],
      ownerRunId: accepted.runId,
      event: { type: "event", method: "values", params: { timestamp: 1, namespace: [], data: {} } },
    })
  })
  const response = await restRunStream(s.service, request, accepted.runId, accepted)
  try {
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({
      code: "resync_required",
      metadata: { b4: { runId: accepted.runId, receipt: { submissionId: token } } },
    })
  } finally {
    if (!response.bodyUsed) await response.body?.cancel()
  }
})

it.each([false, true])("joins midway through a message (compacted=%s)", async (compacted) => {
  const s = await setup()
  const run = (await (await s.call("/runs", { ...keep(), stream_mode: "messages" })).json()) as Run
  const store = await s.f.store(threadId)
  const append = (...items: import("@b4run/sdk/agent-protocol").AspMessagesData[]) =>
    store.transaction(async (tx) => {
      for (const data of items)
        await tx.journal.append({
          ownerRunId: run.run_id,
          namespace: [],
          event: {
            type: "event",
            method: "messages",
            params: { timestamp: 1, namespace: [], node: "model", data },
          },
        })
    })
  await append(
    { event: "message-start", id: "answer", role: "ai" },
    {
      event: "content-block-start",
      index: 0,
      content: { type: "text", text: "A" },
    },
  )
  const prefix = "x".repeat(256)
  await append(
    ...Array.from(prefix, (text) => ({
      event: "content-block-delta" as const,
      index: 0,
      delta: { type: "text-delta" as const, text },
    })),
  )
  if (compacted)
    await store.transaction((tx) => tx.retain!(new Date(Date.now() + 25 * 3600_000).toISOString()))
  const joined = await s.call(`/runs/${run.run_id}/stream`)
  await append({
    event: "content-block-delta",
    index: 0,
    delta: { type: "text-delta", text: "雪" },
  })
  await s.execution.tick()
  await s.execution.idle()
  // A slow join must yield to cancellation and avoid rediscovering the Run per old token.
  const lookup = vi.spyOn(runtimeStorageRegistration(s.f.storage), "findRun")
  let yielded = false
  const timer = setTimeout(() => {
    yielded = true
  }, 0)
  let text: string
  try {
    text = await joined.text()
    expect(lookup.mock.calls.length).toBeLessThan(32)
    expect(yielded).toBe(true)
  } finally {
    clearTimeout(timer)
    lookup.mockRestore()
  }
  expect(text.match(/^event: .+$/gm)).toEqual(["event: metadata", "event: messages", "event: end"])
  const replacement = text.split("event: messages\ndata: ")[1]?.split("\n")[0]
  expect(JSON.parse(replacement ?? "null")).toEqual({
    id: "answer",
    role: "assistant",
    content: [{ type: "text", text: `A${prefix}雪` }],
  })
})

it("lets a revocation run while draining a backlog of filtered frames", async () => {
  const s = await setup()
  const run = (await (await s.call("/runs", keep())).json()) as Run
  const joined = await s.call(`/runs/${run.run_id}/stream`)
  const store = await s.f.store(threadId)
  await store.transaction(async (tx) => {
    for (let n = 0; n < 64; n++)
      await tx.journal.append({
        ownerRunId: run.run_id,
        namespace: [],
        event: {
          type: "event",
          method: "custom",
          params: { timestamp: 1, namespace: [], data: { name: "progress", payload: n } },
        },
      })
  })
  await s.execution.tick()
  await s.execution.idle()
  const timer = setTimeout(() => s.f.deny(), 0)
  try {
    const text = await joined.text()
    expect(text.match(/^event: .+$/gm)).toEqual(["event: metadata", "event: error"])
    expect(text).toContain('"code":"not_found"')
  } finally {
    clearTimeout(timer)
  }
})

it("uses safe SSE error framing if observation authority is withdrawn", async () => {
  const s = await setup()
  const run = (await (await s.call("/runs", keep())).json()) as Run
  const joined = await s.call(`/runs/${run.run_id}/stream`)
  s.f.deny()
  const text = await joined.text()
  expect(text.match(/^event: .+$/gm)).toEqual(["event: metadata", "event: error"])
  expect(text).toContain('"code":"not_found"')
  expect((await s.f.snapshot(threadId)).inbox.every((item) => item.kind !== "control")).toBe(true)
})

it("does not restore a dangling pointer after an earlier checkpoint-free Run is deleted", async () => {
  const s = await setup()
  const first = (await (await s.call("/runs", keep())).json()) as Run
  await s.execution.tick()
  await s.execution.idle()
  const next = (await (await s.call("/runs", { thread_id: threadId })).json()) as Run
  await s.execution.tick()
  await s.execution.idle()
  expect((await s.call(`/runs/${first.run_id}`, undefined, "DELETE")).status).toBe(204)
  expect(
    (await s.call(`/runs/${next.run_id}/cancel?action=rollback&wait=true`, undefined, "POST"))
      .status,
  ).toBe(204)
  expect((await s.f.snapshot(threadId)).thread?.currentRunId).toBeNull()
  expect((await s.call("/runs", { thread_id: threadId })).status).toBe(200)
})

it.each(["delete", "rollback"])(
  "reauthorizes immutable journal contributors after %s",
  async (operation) => {
    const s = await setup(async ({ store, run }) => {
      await store.transaction(async (tx) => {
        await tx.journal.append({
          namespace: [],
          ownerRunId: run.run.run_id,
          event: {
            type: "event",
            method: "custom",
            params: {
              namespace: [],
              timestamp: Date.now(),
              data: { name: "progress", payload: { message: "private" } },
            },
          },
        })
      })
      return {}
    })
    const threads = createProtocolThreadService(s.f.authority)
    await threads.create(s.f.request(), { thread_id: threadId })
    const run = (await (await s.call("/runs", keep())).json()) as Run
    await s.execution.tick()
    await s.execution.idle()
    const subscribe = () =>
      openSubscription(
        s.f.authority,
        s.f.request(),
        threadId,
        { since: 0, channels: ["custom:progress"] },
        new AbortController().signal,
      )
    const joined = await subscribe()
    const response =
      operation === "delete"
        ? await s.call(`/runs/${run.run_id}`, undefined, "DELETE")
        : await s.call(`/runs/${run.run_id}/cancel?action=rollback&wait=true`, undefined, "POST")
    expect(response.status).toBe(204)
    expect((await s.f.snapshot(threadId)).runs).toHaveLength(0)
    expect((await (await subscribe()).next())?.method).toBe("custom")
    s.f.removeOriginalAgent()
    await expect(joined.next()).rejects.toMatchObject({ code: "not_found" })
    await expect(subscribe()).rejects.toMatchObject({ code: "not_found" })
    await expect(threads.get(s.f.request(), threadId)).rejects.toMatchObject({
      code: "not_found",
    })
  },
)

it("keeps deleted predecessors private after automatic Thread cleanup", async () => {
  const checkpoint = crypto.randomUUID()
  const s = await setup(async ({ store, run }) => {
    await store.transaction(async (tx) => {
      if ((await tx.checkpoints.list()).length) return
      await tx.checkpoints.put({
        ownerRunId: run.run.run_id,
        namespace: [],
        lineage: [],
        masked: false,
        state: { checkpoint: { checkpoint_id: checkpoint }, values: {} },
        parentCheckpointId: null,
        payload: null,
      })
    })
    return {}
  })
  const original = (await (await s.call("/runs", keep())).json()) as Run
  await s.execution.tick()
  await s.execution.idle()
  const id = `/runs/${original.run_id}`
  expect((await s.call(id, undefined, "DELETE")).status).toBe(204)
  expect((await s.f.snapshot(threadId)).runs[0]?.deleted).toBe(true)
  const second = (await (
    await s.call("/runs", { thread_id: threadId, on_completion: "delete" })
  ).json()) as Run
  await s.execution.tick()
  await s.execution.idle()
  expect((await s.call(`/runs/${second.run_id}`)).status).toBe(200)
  expect((await s.call(id)).status).toBe(404)
  expect((await s.call(id + "/cancel", undefined, "POST")).status).toBe(404)
  expect(await (await s.call("/runs/search", {})).json()).toMatchObject([{ run_id: second.run_id }])
  expect(await (await s.call("/runs/search", lookup)).json()).toMatchObject({
    code: "submission_target_gone",
  })
})
