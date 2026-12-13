import { createServer } from "node:http"
import type { Run } from "@b4run/sdk/agent-protocol"
import { afterEach, expect, it } from "vitest"
import { setRequestPrincipal } from "../src/lib/dev/auth.ts"
import { toWebRequest, writeNodeResponse } from "../src/lib/dev/node-web-adapter.ts"
import { protocolErrorResponse } from "../src/lib/dev/protocol/errors.ts"
import { handleRunRoutes, type ProtocolRunService } from "../src/lib/dev/protocol/routes-runs.ts"
import { createExecutionHost, type ExecutionHostOptions } from "../src/lib/runtime/executor.ts"
import { createPermissionService, parkPermissions } from "../src/lib/runtime/permissions.ts"
import { body, fixture, threadId, token } from "./fixtures/protocol-admission.ts"

const close: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of close.splice(0).reverse()) await cleanup()
})

async function setup(
  invoke: ExecutionHostOptions["invoke"] = async () => ({ values: { output: 42 } }),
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
const lookup = { metadata: { "b4.submissionId": token, "b4.submissionKind": "b4" } }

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
      metadata: { b4: { lookup: { state: "accepted", receipt: { runId: run.run_id } } } },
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
  Object.assign(s.service, { backgroundRuns: false, continueAfterDisconnect: false })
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
  const result = (await (await s.call("/runs/wait", { input: 0 })).json()) as { run: Run }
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

it("frames selected committed modes and refuses ownership on stream retry", async () => {
  const s = await setup(async ({ store, run }) => {
    await store.transaction(async (tx) => {
      for (const event of [
        {
          type: "event",
          method: "updates",
          params: { namespace: [], timestamp: 1, data: { node: "step", values: { count: 1 } } },
        },
        {
          type: "event",
          method: "custom",
          params: { namespace: [], timestamp: 2, data: { name: "news", payload: "雪" } },
        },
      ] as const)
        await tx.journal.append({ namespace: [], ownerRunId: run.run.run_id, event })
    })
    return { values: { count: 1 } }
  })
  const value = { ...keep(), stream_mode: ["messages", "updates", "custom", "values"] }
  const response = await s.call("/runs/stream", value)
  const retry = await s.call("/runs/stream", value)
  expect(retry.status).toBe(409)
  expect(await retry.json()).toMatchObject({ metadata: { b4: { receipt: { replayed: true } } } })
  await s.execution.tick()
  await s.execution.idle()
  const events = await response.text()
  expect(events.match(/^event: .+$/gm)).toEqual([
    "event: metadata",
    "event: messages",
    "event: updates",
    "event: custom",
    "event: values",
    "event: end",
  ])
  expect(events).toContain('"content":"hello"')
  expect(events).toContain('"payload":"雪"')
  expect(events).toContain("id: ")
  expect(s.count()).toBe(1)
})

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

it("wait settles at a permission park and input resumes exactly once", async () => {
  const s = await setup(async ({ store, run }) => {
    if (!run.metadata.previousRunId)
      await store.transaction((tx) =>
        parkPermissions(tx, run.run.run_id, [
          {
            interruptId: "approval",
            namespace: [],
            request: { kind: "tool", detail: { toolName: "example", suggestedPattern: "example" } },
            protectedProposal: { id: "approval" },
          },
        ]),
      )
    return { values: { completed: true } }
  })
  await s.execution.start()
  const initial = (await (await s.call("/runs/wait", keep())).json()) as { run: Run }
  expect(initial.run.status).toBe("interrupted")
  await s.execution.idle()
  expect(await (await s.call("/runs/wait", keep())).json()).toEqual(initial)
  const resume = {
    thread_id: threadId,
    input: { decision: "once" },
    metadata: { b4: { v: 1, submissionId: crypto.randomUUID() } },
  }
  const result = await (await s.call("/runs/wait", resume)).json()
  expect(result).toMatchObject({
    run: { status: "success", metadata: { b4: { previousRunId: initial.run.run_id } } },
  })
  expect(await (await s.call("/runs/wait", resume)).json()).toEqual(result)
  expect(s.count()).toBe(2)
}, 20_000)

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
            request: { kind: "tool", detail: { toolName: "example", suggestedPattern: "example" } },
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
  const initial = (await (await s.call("/runs/wait", keep())).json()) as { run: Run }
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
      expect(await (await fetch(url)).json()).toMatchObject({ status: "pending" })
      await owned.body?.cancel()
      if (on_disconnect === "continue") finish.resolve()
      await expect
        .poll(async () => ((await (await fetch(url)).json()) as Run).status, { timeout: 5000 })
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

it("joins midway through a message with future replacements only", async () => {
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
            params: { timestamp: 1, namespace: [], data },
          },
        })
    })
  await append(
    { event: "message-start", id: "answer", role: "ai" },
    { event: "content-block-start", index: 0, content: { type: "text", text: "A" } },
  )
  const joined = await s.call(`/runs/${run.run_id}/stream`)
  await append({
    event: "content-block-delta",
    index: 0,
    delta: { type: "text-delta", text: "雪" },
  })
  await s.execution.tick()
  await s.execution.idle()
  const text = await joined.text()
  expect(text.match(/^event: .+$/gm)).toEqual(["event: metadata", "event: messages", "event: end"])
  const replacement = text.split("event: messages\ndata: ")[1]?.split("\n")[0]
  expect(JSON.parse(replacement ?? "null")).toEqual({
    id: "answer",
    role: "assistant",
    content: [{ type: "text", text: "A雪" }],
  })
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
