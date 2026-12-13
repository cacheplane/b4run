import { afterEach, beforeEach, expect, it } from "vitest"
import { createExecutionHost, settleExecution } from "../src/lib/runtime/executor.ts"
import { parkPermissions } from "../src/lib/runtime/permissions.ts"
import { appendState, publicRevision } from "../src/lib/runtime/state.ts"
import { threadId } from "./fixtures/protocol-admission.ts"
import { protocolTransport } from "./fixtures/protocol-transport.ts"

let t: Awaited<ReturnType<typeof protocolTransport>>
beforeEach(async () => {
  t = await protocolTransport()
})
afterEach(async () => {
  await t.close()
})

it("uses HTTP errors for transport faults and correlated CDDL errors for parsed commands", async () => {
  const url = await t.listen()
  const send = (body: string) => fetch(`${url}/commands`, { method: "POST", body })
  expect((await send("{")).status).toBe(400)
  expect((await send("x".repeat(1048577))).status).toBe(413)
  const response = await send('{"id":3,"method":"other","params":{}}')
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ type: "error", id: 3, error: "unknown_command" })
  expect(await t.command("run.start", {}, { id: -1 })).toMatchObject({
    id: null,
    error: "invalid_argument",
  })
  for (const [method, params] of [
    ["subscription.subscribe", { channels: ["tools"] }],
    ["subscription.unsubscribe", { subscriptionId: "s" }],
    ["subscription.reconnect", { runId: threadId }],
  ] as const)
    expect(await t.command(method, params)).toMatchObject({ id: 1, error: "not_supported" })
})

it("creates lazily, keeps RunResult closed and resolves initial retries before active steering", async () => {
  const token = crypto.randomUUID()
  const accepted = await t.start("hello", token)
  expect(accepted).toMatchObject({ type: "success", id: 1, result: { runId: expect.any(String) } })
  expect(Object.keys(accepted.result)).toEqual(["runId"])
  expect(accepted.meta.b4.receipt).toMatchObject({
    runId: accepted.result.runId,
    submissionId: token,
  })
  expect((await t.start("hello", token)).meta.b4.receipt.replayed).toBe(true)
  expect(await t.start("other", token)).toMatchObject({
    meta: { b4: { code: "submission_conflict" } },
  })
  const steer = await t.start("continue")
  expect(steer.result).toEqual(accepted.result)
  expect(steer.meta.b4.receipt.inputId).toBeTruthy()
  const snapshot = await t.f.snapshot(threadId)
  expect(snapshot.runs).toHaveLength(1)
  expect(snapshot.inbox.filter((row) => row.kind === "inject")).toHaveLength(1)
})

it("checks the exact injection namespace, privilege and message-level token", async () => {
  const { result } = await t.start("hello")
  const token = crypto.randomUUID()
  const message = { role: "user", content: "hello", b4: { v: 1, submissionId: token } }
  const send = (namespace: string[], role = "user") =>
    t.command("input.inject", { namespace, message: { ...message, role } })
  expect(await send(["absent"])).toMatchObject({ error: "no_such_namespace" })
  expect(await send([], "system")).toMatchObject({
    error: "not_supported",
    meta: { b4: { feature: "systemInjection" } },
  })
  expect(await send([])).toMatchObject({
    result: { runId: result.runId, b4: { receipt: { submissionId: token } } },
  })
  expect((await send([])).result.b4.receipt.replayed).toBe(true)
})

it("resolves actual agent and state resources without exposing internal metadata", async () => {
  await t.start({ messages: [{ id: "m1", role: "user", content: "hi" }] })
  const state = await t.command("state.get", { namespace: [], keys: ["messages"] })
  expect(state.result).toEqual({
    values: { messages: [{ id: "m1", role: "user", content: "hi" }] },
  })
  expect(await t.command("state.get", { namespace: ["x"] })).toMatchObject({
    error: "no_such_namespace",
  })
  expect((await t.command("state.listCheckpoints", {})).result).toEqual({ checkpoints: [] })
  expect((await t.command("agent.getTree", {})).result.tree).toMatchObject({
    namespace: [],
    status: "started",
    graphName: "/chat#agent",
  })
  expect(await t.command("agent.getTree", { runId: threadId })).toMatchObject({
    error: "no_such_run",
  })
  const b4 = { v: 1, submissionId: crypto.randomUUID() }
  expect(await t.command("state.fork", { checkpointId: threadId }, { b4 })).toMatchObject({
    error: "no_such_checkpoint",
  })
  expect(await t.command("state.fork", { checkpointId: threadId, b4 })).toMatchObject({
    error: "invalid_argument",
  })
  t.f.deny()
  expect(await t.command("state.get", { namespace: [] })).toMatchObject({
    error: "permission_denied",
  })
})

it.each([1, 2])(
  "consumes all %i prompts once and replays against the original pause",
  async (count) => {
    const { result } = await t.start("hi")
    const host = createExecutionHost({
      storage: t.f.storage,
      permissions: t.service.permissions,
      async invoke({ run, store }) {
        await store.transaction((tx) =>
          parkPermissions(
            tx,
            run.run.run_id,
            [[], ["child"]].slice(0, count).map((namespace) => ({
              namespace,
              interruptId: "approval",
              protectedProposal: { namespace },
              request: { kind: "tool", detail: { toolName: "effect", suggestedPattern: "effect" } },
            })),
            "required",
          ),
        )
        return {}
      },
    })
    try {
      await host.tick()
      await host.idle()
      const parked = await t.f.snapshot(threadId)
      expect(parked.pending).toHaveLength(count)
      const responses = parked.pending.map(({ input, namespace }) => ({
        namespace,
        interruptId: input.data.interruptId,
        response: { decision: "once", grant: input.data.b4.grant },
      }))
      const token = crypto.randomUUID()
      const respond = (batch: unknown) =>
        t.command("input.respond", {
          responses: batch,
          metadata: { b4: { v: 1, submissionId: token } },
        })
      if (count === 2) {
        expect(await respond(responses.slice(1))).toMatchObject({
          meta: { b4: { code: "incomplete_responses" } },
        })
        expect((await t.f.snapshot(threadId)).grants).toEqual(parked.grants)
      }
      const submit = () =>
        count === 1 ? t.start(responses[0]?.response, token) : respond(responses)
      const accepted = await submit()
      expect(accepted.type).toBe("success")
      expect(accepted.result.runId).not.toEqual(result.runId)
      const retry = await submit()
      expect(retry.result.runId).toBe(accepted.result.runId)
      expect((count === 1 ? retry.meta : retry.result).b4.receipt.replayed).toBe(true)
      expect((await t.f.snapshot(threadId)).runs).toHaveLength(2)
    } finally {
      await host.close()
    }
  },
)

it("forks an authorized checkpoint atomically and resolves repeat tokens on the original Thread", async () => {
  const { result } = await t.start("seed")
  const checkpointId = crypto.randomUUID()
  const store = await t.f.store(threadId)
  await store.transaction(async (tx) => {
    await settleExecution(tx, result.runId, { reason: "completed", status: "success" })
    const current = await tx.thread.get()
    if (!current) throw new Error("Missing source")
    const cp = publicRevision(checkpointId, null, { values: { x: 1 } }, { agentId: "/chat#agent" })
    await appendState(tx, cp, "update", 1)
    await tx.thread.put({
      ...current,
      headCheckpointId: checkpointId,
      revision: current.revision + 1,
      protectedMetadata: { ...current.protectedMetadata, stateHead: checkpointId },
    })
  })
  const b4 = { v: 1, submissionId: crypto.randomUUID() }
  const send = (input: unknown) => t.command("state.fork", { checkpointId, input }, { b4 })
  const list = await t.command("state.listCheckpoints", { namespace: [] })
  expect(list.result.checkpoints).toMatchObject([{ id: checkpointId, step: 1 }])
  const [first, parallel] = await Promise.all([send("branch"), send("branch")])
  expect(parallel.result).toEqual(first.result)
  expect([first.meta.b4.receipt.replayed, parallel.meta.b4.receipt.replayed].sort()).toEqual([
    false,
    true,
  ])
  expect(first).toMatchObject({
    type: "success",
    result: { threadId: expect.any(String), runId: expect.any(String) },
  })
  expect(Object.keys(first.result).sort()).toEqual(["runId", "threadId"])
  expect(first.meta.b4.receipt.runId).toBe(first.result.runId)
  expect((await send("branch")).meta.b4.receipt.replayed).toBe(true)
  expect(await send("changed")).toMatchObject({ meta: { b4: { code: "submission_conflict" } } })
  expect((await t.f.lookup(b4.submissionId, { "b4.operationThreadId": threadId }))[0]?.run_id).toBe(
    first.result.runId,
  )
  const destination = await t.f.snapshot(first.result.threadId)
  expect(destination.runs).toHaveLength(1)
  expect(destination.thread?.thread.values).toEqual({ x: 1 })
  expect(destination.thread?.headCheckpointId).not.toBe(checkpointId)
  expect((await store.snapshot()).runs).toHaveLength(1)
  const continuationId = crypto.randomUUID()
  const noInput = () =>
    t.command("state.fork", { checkpointId }, { b4: { v: 1, submissionId: continuationId } })
  const accepted = await noInput()
  expect(accepted.type).toBe("success")
  expect(accepted.result.threadId).not.toBe(first.result.threadId)
  expect((await noInput()).meta.b4.receipt.replayed).toBe(true)
  const branch = await t.f.snapshot(accepted.result.threadId)
  expect(branch.receipts[0]?.operation?.resolved.forkContinuation).toBe(true)
  expect(branch.runs[0]?.preRunState?.values).toEqual({ x: 1 })
  t.f.revokeOrigin(threadId)
  expect(await send("branch")).toMatchObject({ error: "permission_denied" })
})
