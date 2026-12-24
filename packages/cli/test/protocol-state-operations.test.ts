import type { B4Thread, B4ThreadState, RuntimeStore } from "@b4run/sdk/agent-protocol"
import { AIMessage, HumanMessage } from "@langchain/core/messages"
import { emptyCheckpoint } from "@langchain/langgraph-checkpoint"
import { afterEach, expect, it } from "vitest"
import { readCommand } from "../src/lib/dev/protocol/command-read.ts"
import { createRuntimeCheckpointSaver } from "../src/lib/runtime/checkpoint-saver.ts"
import { createExecutionHost } from "../src/lib/runtime/executor.ts"
import { resolveProtocolLimits } from "../src/lib/runtime/protocol-limits.ts"
import { runtimeStorageRegistration } from "../src/lib/runtime/storage-host.ts"
import {
  copyProtocolThread,
  createProtocolThreadService,
} from "../src/lib/runtime/thread-resources.ts"
import { body, fixture, threadId } from "./fixtures/protocol-admission.ts"

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
})

async function expireReplay(store: RuntimeStore) {
  await store.transaction(async (tx) => {
    if (!tx.retain) throw new Error("Missing journal retention")
    await tx.retain(new Date(Date.now() + 25 * 3600_000).toISOString())
  })
  expect(await store.transaction((tx) => tx.journal.read(0))).toEqual([])
}

async function setup({
  toolCount = 0,
  protectedTask = false,
  streamed = false,
  earlier = false,
  draftBeforeCommit = false,
  answers = [
    new AIMessage({ id: "native-1", content: "same" }),
    new AIMessage({ id: "native-2", content: "same" }),
  ],
} = {}) {
  const f = await fixture()
  cleanup.push(() => f.close())
  const request = f.request()
  const historyKey = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ])
  const options = {
    ...f.authority,
    historyKey,
    stateFields: async () => [
      { name: "tags", reducer: "append" as const, default: [] },
      { name: "detail", reducer: "replace" as const, default: {} },
    ],
  }
  const service = createProtocolThreadService(options)
  const registration = runtimeStorageRegistration(f.storage)
  let frozen: B4Thread | undefined
  let invocations = 0
  const host = createExecutionHost({
    storage: f.storage,
    async invoke({ store, run }) {
      invocations++
      const saver = createRuntimeCheckpointSaver({
        store,
        runId: run.run.run_id,
        namespace: [],
        publicStateFields: ["tags", "detail"],
      })
      const config = { configurable: { thread_id: run.run.thread_id, checkpoint_ns: "" } }
      if (invocations > 1) {
        const previous = await saver.getTuple(config)
        return {
          values: {
            id: previous?.checkpoint.id,
            tags: previous?.checkpoint.channel_values.tags,
            writes: previous?.pendingWrites,
          },
        }
      }
      const checkpoint = emptyCheckpoint()
      checkpoint.channel_values = {
        tags: ["original"],
        detail: { before: 1 },
        _private: "never exposed",
        messages: [
          new HumanMessage({ id: "user-1", content: "hello" }),
          ...(streamed ? answers : []),
        ],
      }
      const first = emptyCheckpoint()
      first.channel_values = { messages: [new HumanMessage({ id: "user-1", content: "hello" })] }
      const parent = earlier
        ? await saver.put(config, first, { source: "input", step: -1, parents: {} }, {})
        : config
      if (streamed)
        await store.transaction(async (tx) => {
          for (const id of ["stream-1", "stream-2"]) {
            for (const data of [
              { event: "message-start", id, role: "ai" },
              { event: "content-block-start", index: 0, content: { type: "text", text: "same" } },
              { event: "message-finish" },
            ] as const)
              await tx.journal.append({
                namespace: [],
                ownerRunId: run.run.run_id,
                event: {
                  type: "event",
                  method: "messages",
                  params: { namespace: [], timestamp: Date.now(), data },
                },
              })
          }
        })
      if (toolCount)
        await store.transaction(async (tx) => {
          for (let i = 0; i < toolCount; i++) {
            const toolCallId = `item-${i}`
            for (const data of [
              { event: "tool-started", toolCallId, toolName: "read", input: { file: i } },
              { event: "tool-finished", toolCallId, output: { index: i } },
            ] as const)
              await tx.journal.append({
                namespace: [],
                ownerRunId: run.run.run_id,
                event: {
                  type: "event",
                  method: "tools",
                  params: { namespace: [], timestamp: Date.now(), data },
                },
              })
          }
        })
      if (earlier && toolCount > 256) frozen = (await service.get(request, threadId)) as B4Thread
      const startDraft = () =>
        store.transaction(async (tx) => {
          for (const data of [
            { event: "message-start", id: "late-draft", role: "ai" },
            { event: "content-block-start", index: 0, content: { type: "text", text: "part" } },
          ] as const)
            await tx.journal.append({
              namespace: [],
              ownerRunId: run.run.run_id,
              event: {
                type: "event",
                method: "messages",
                params: { namespace: [], timestamp: Date.now(), data },
              },
            })
        })
      if (draftBeforeCommit) await startDraft()
      const saved = await saver.put(
        parent,
        checkpoint,
        { source: "loop", step: 0, parents: {} },
        {},
      )
      if (draftBeforeCommit) frozen = (await service.get(request, threadId)) as B4Thread
      if (earlier && !draftBeforeCommit) await startDraft()
      if (protectedTask)
        await saver.putWrites(
          saved,
          [["__interrupt__", { id: "unresolved", value: { interruptId: "pending" } }]],
          "task",
        )

      return {}
    },
  })
  cleanup.push(() => host.close())
  await f.admit(body({ thread_id: threadId, if_not_exists: "create" }))
  await host.tick()
  await host.idle()
  const get = async (id = threadId) => (await service.get(request, id)) as B4Thread
  const initial = await get()
  expect(initial.status).toBe("idle")
  expect(initial.values).toEqual({ tags: ["original"], detail: { before: 1 } })
  return {
    f,
    host,
    options,
    service,
    request,
    registration,
    frozen,
    initial,
    get,
    count: () => invocations,
  }
}

it("keeps message identity, checkpoint summaries and signed history stable across replay expiry", async () => {
  const { f, options, service, request, initial, get } = await setup({
    earlier: true,
    streamed: true,
    toolCount: 1,
  })
  const summaries = () =>
    readCommand(options, request, threadId, { id: 1, method: "state.listCheckpoints", params: {} })
  const before = await summaries()
  const [first] = (await service.history(request, threadId, {
    limit: 1,
  })) as readonly B4ThreadState[]
  const cursor = first?.metadata.b4.history.nextBefore
  if (!cursor) throw new Error("Missing frozen cursor")
  const page = await service.history(request, threadId, { before: cursor })
  const store = await f.store(threadId)
  await expireReplay(store)
  expect(await summaries()).toEqual(before)
  const recovered = await get()
  expect(recovered.messages).toEqual(initial.messages)
  expect(recovered.metadata.b4.activity).toEqual(initial.metadata.b4.activity)
  expect(await service.history(request, threadId, { before: cursor })).toEqual(page)
  const copy = await get((await service.copy(request, threadId)).thread_id)
  expect(copy.metadata.b4.activity.map((item) => item.id)).toContain("item-0")
})

it("links each completed model draft to its checkpoint message without merging repeated answers", async () => {
  const { initial } = await setup({ streamed: true })
  expect(initial.messages?.map((message) => message.id)).toEqual(["user-1", "native-1", "native-2"])
  expect(
    initial.metadata.b4.activity
      .filter((item) => item.type === "message")
      .map((item) => item.payload),
  ).toEqual([{ messageId: "user-1" }, { messageId: "native-1" }, { messageId: "native-2" }])
})

it.each(["first", "delayed", "mixed", "idless"] as const)(
  "preserves interrupted draft order after replay expiry (%s checkpoint)",
  async (kind) => {
    const answers = [
      new AIMessage({ id: "native-1", content: "same" }),
      new AIMessage({
        id: "native-2",
        content:
          kind === "mixed"
            ? [
                { type: "reasoning", reasoning: "context" },
                { type: "text", text: "same" },
              ]
            : "same",
      }),
      ...(kind === "idless" ? [new AIMessage("no id")] : []),
    ]
    const streamed = kind !== "first"
    const { f, get, initial } = await setup({
      earlier: streamed,
      streamed,
      draftBeforeCommit: kind !== "idless",
      answers,
    })
    const expected = [
      "user-1",
      ...(streamed ? answers.map((answer) => answer.id) : []),
      "late-draft",
    ]
    expect(initial.messages?.map((message) => message.id)).toEqual(expected)
    expect(initial.metadata.b4.activity.filter((item) => item.type === "message")).toMatchObject([
      { id: "user-1" },
      ...(streamed
        ? [
            { id: "stream-1", payload: { messageId: "native-1" } },
            { id: "stream-2", payload: { messageId: "native-2" } },
          ]
        : []),
      { id: "late-draft", state: "interrupted" },
    ])
    await f.admit(
      body({
        thread_id: threadId,
        input: { messages: [{ id: "user-2", role: "user", content: "next" }] },
        metadata: { b4: { v: 1, submissionId: crypto.randomUUID() } },
      }),
    )
    const store = await f.store(threadId)
    const before = await store.snapshot()
    expect(before.thread?.thread.messages?.map((message) => message.id)).toEqual([
      ...expected.slice(0, -1),
      "user-2",
    ])
    const next = await get()
    expect(next.messages?.map((message) => message.id)).toEqual([...expected, "user-2"])
    await expireReplay(store)
    const replay = await get()
    expect(replay.messages).toEqual(next.messages)
    expect(replay.metadata.b4.activity).toEqual(next.metadata.b4.activity)
    expect((await store.snapshot()).checkpoints).toEqual(before.checkpoints)
  },
)

it.each(["run-late-draft", "other-provider-id"])(
  "links buffered partial text only to its exact model invocation (%s)",
  async (id) => {
    const { initial, frozen } = await setup({
      earlier: true,
      streamed: true,
      draftBeforeCommit: true,
      answers: [
        new AIMessage({ id: "a", content: "same" }),
        new AIMessage({ id: "b", content: "same" }),
        new AIMessage({ id, content: "part and the rest" }),
      ],
    })
    const matched = id === "run-late-draft"
    if (!frozen) throw new Error("Missing active stream snapshot")
    for (const thread of [frozen, initial]) {
      expect(thread.messages?.map((message) => message.id)).toEqual([
        "user-1",
        "a",
        "b",
        ...(matched ? [] : ["late-draft"]),
        id,
      ])
      expect(thread.metadata.b4.activity.find((item) => item.id === "late-draft")).toMatchObject({
        state: thread === frozen ? "open" : "interrupted",
        payload: { messageId: matched ? id : "late-draft" },
      })
    }
  },
)

it("pins same-Run activity at the selected ancestor across history, copy and state edits", async () => {
  const { initial, request, service, options, f, get } = await setup({
    earlier: true,
    streamed: true,
    toolCount: 1,
  })
  const checkpointId = initial.metadata.b4.checkpoint?.parent_checkpoint_id
  if (!checkpointId) throw new Error("Missing parent")
  expect(initial.messages?.some((message) => message.id === "late-draft")).toBe(true)
  const [history] = (await service.history(request, threadId, {
    before: checkpointId,
  })) as readonly B4ThreadState[]
  expect(history?.metadata.b4.activity.map((a) => a.id)).toEqual(["user-1"])
  const cut = await f.snapshot(threadId)
  const destinationThreadId = crypto.randomUUID()
  await copyProtocolThread(
    options,
    request,
    threadId,
    {
      destinationThreadId,
      checkpointId,
      revision: cut.revision,
      generation: cut.scope.generation,
      namespace: [],
    },
    async () => {},
  )
  const copied = await get(destinationThreadId)
  expect(copied.metadata.b4.activity.map((a) => a.id)).toEqual(["user-1"])
  const edited = (await service.patch(request, threadId, {
    checkpoint: { checkpoint_id: checkpointId },
    values: { tags: ["selected"] },
  })) as B4Thread
  expect(edited.messages?.map((m) => m.id)).toEqual(["user-1"])
  expect(edited.metadata.b4.activity.map((a) => a.id)).toEqual(["user-1"])
  expect(edited.metadata.b4.run).toBeNull()
  const facts = await (await f.store(threadId)).transaction((tx) =>
    tx.journal.read(cut.throughSeq, 10),
  )
  expect(facts.at(-1)?.event).toMatchObject({
    method: "custom",
    params: {
      data: {
        name: "b4.history",
        payload: {
          v: 1,
          reason: "state_edit",
          revision: edited.metadata.b4.revision,
          removedRunIds: [],
        },
      },
    },
  })
})

it("keeps the active cursor frozen when the same Run later commits a child checkpoint", async () => {
  const { frozen, service, request } = await setup({ earlier: true, toolCount: 257 })
  const cursor = frozen?.metadata.b4.history.nextBefore
  if (!cursor) throw new Error("Expected an active history page")
  const [page] = (await service.history(request, threadId, {
    before: cursor,
    limit: 1,
  })) as readonly B4ThreadState[]
  expect(page?.metadata.b4.throughSeq).toEqual(frozen?.metadata.b4.throughSeq)
  expect(page?.metadata.b4.activity).toHaveLength(256)
  expect(page?.metadata.b4.activity.at(-1)?.id).toBe("item-254")
}, 30_000)

it("rolls back a state edit if any newly stamped event exceeds the output quota", async () => {
  const { f, options, request, initial, get } = await setup()
  const service = createProtocolThreadService({
    ...options,
    protocolLimits: resolveProtocolLimits({ eventBytes: 2048 }),
  })
  const before = await f.snapshot(threadId)
  await expect(
    service.patch(request, threadId, {
      messages: [{ id: "large", role: "user", content: "é".repeat(2048) }],
    }),
  ).rejects.toMatchObject({ code: "capacity_exceeded" })
  expect(await get()).toEqual(initial)
  expect((await f.snapshot(threadId)).checkpoints).toEqual(before.checkpoints)
  await expect(
    service.patch(request, threadId, { values: { tags: ["fits"] } }),
  ).resolves.toMatchObject({
    values: { tags: ["original", "fits"] },
  })
})

it("bounds copied events and each returned history or search snapshot", async () => {
  const { service, options, request, registration } = await setup()
  await service.patch(request, threadId, { values: { detail: { text: "é".repeat(2048) } } })
  const bounded = createProtocolThreadService({
    ...options,
    protocolLimits: resolveProtocolLimits({ eventBytes: 2048 }),
  })
  await expect(bounded.copy(request, threadId)).rejects.toMatchObject({ code: "capacity_exceeded" })
  expect(await registration.listThreads()).toHaveLength(1)
  const reader = createProtocolThreadService({
    ...options,
    protocolLimits: resolveProtocolLimits({ snapshotBytes: 2048 }),
  })
  await expect(reader.history(request, threadId, {})).rejects.toMatchObject({
    code: "capacity_exceeded",
  })
  await expect(reader.search(request, {})).rejects.toMatchObject({ code: "capacity_exceeded" })
  await expect(reader.search(request, { metadata: { missing: true } })).resolves.toEqual([])
})

it("blocks state edits while workspace inspection owns the Thread and allows annotations", async () => {
  const { options, request } = await setup()
  const service = createProtocolThreadService({ ...options, isInspecting: () => true })
  await expect(
    service.patch(request, threadId, { values: { tags: ["blocked"] } }),
  ).rejects.toMatchObject({ code: "thread_busy" })
  await expect(
    service.patch(request, threadId, { metadata: { title: "allowed" } }),
  ).resolves.toMatchObject({ metadata: { title: "allowed" } })
})

it("merges declared reducers and stable message IDs, pins authorized history, and never invokes on PATCH", async () => {
  const { service, request, initial, count } = await setup()
  const next = (await service.patch(request, threadId, {
    values: { tags: ["second"], detail: { after: 2 } },
    messages: [
      { id: "user-1", role: "user", content: "replaced" },
      { id: "new", role: "user", content: "new" },
    ],
    metadata: { title: "changed" },
  })) as B4Thread
  expect(next.values).toEqual({ tags: ["original", "second"], detail: { after: 2 } })
  expect(next.messages?.map((message) => message.content)).toEqual(["replaced", "new"])
  expect(next.metadata.b4.checkpoint?.parent_checkpoint_id).toBe(
    initial.metadata.b4.checkpoint?.checkpoint_id,
  )
  const page = (await service.history(request, threadId, { limit: 1 })) as readonly B4ThreadState[]
  const history = page[0]?.metadata.b4.history
  if (!history?.nextBefore) throw new Error("Expected signed history cursor")
  expect(history.anchor).toEqual(next.metadata.b4.history.anchor)
  await service.patch(request, threadId, { values: { tags: ["newer"] } })
  const older = (await service.history(request, threadId, {
    before: history.nextBefore,
  })) as readonly B4ThreadState[]
  expect(older).toHaveLength(1)
  expect(older[0]?.metadata.b4.history).toEqual({
    anchor: history.anchor,
    nextBefore: null,
    complete: true,
  })
  expect(older[0]?.values).toEqual(initial.values)
  await expect(
    service.history(request, threadId, { before: `${history.nextBefore}0` }),
  ).rejects.toMatchObject({ code: "history_changed" })
  await expect(
    service.patch(request, threadId, { values: { _private: "bad" } }),
  ).rejects.toMatchObject({ code: "invalid_argument" })
  expect(count()).toBe(1)
}, 30_000)

it("copies a coherent ancestry without Runs or authority, then hydrates a fresh native invocation", async () => {
  const { f, service, request, get, host, count } = await setup()
  await service.patch(request, threadId, { values: { tags: ["copied"] } })
  const original = await get()
  const copy = (await service.copy(request, threadId)) as B4Thread
  expect(copy.thread_id).not.toBe(threadId)
  expect(copy.values).toEqual(original.values)
  expect(copy.metadata.b4.run).toBeNull()
  expect(copy.metadata.b4.generation).not.toEqual(original.metadata.b4.generation)
  const store = await f.store(copy.thread_id)
  const cut = await store.snapshot()
  for (const rows of [cut.runs, cut.grants, cut.pending, cut.receipts, cut.inbox])
    expect(rows).toHaveLength(0)
  const history = (await service.history(request, copy.thread_id, {})) as readonly B4ThreadState[]
  expect(history).toHaveLength(2)
  expect(history[0]?.metadata.b4.lineage.sourceCheckpointId).toEqual(
    original.metadata.b4.checkpoint?.checkpoint_id,
  )
  expect(history[0]?.checkpoint.checkpoint_id).not.toEqual(
    original.metadata.b4.checkpoint?.checkpoint_id,
  )
  expect(JSON.stringify(history)).not.toContain("_private")
  expect(count()).toBe(1)
  const admission = await f.admit(
    body({
      thread_id: copy.thread_id,
      input: { messages: [{ id: "user-2", role: "user", content: "another message" }] },
      metadata: { b4: { v: 1, submissionId: crypto.randomUUID() } },
    }),
  )
  await host.tick()
  await host.idle()
  const after = await (await f.store(copy.thread_id)).snapshot()
  expect(after.runs.find((r) => r.run.run_id === admission.runId)?.result?.values).toEqual({
    id: copy.metadata.b4.checkpoint?.checkpoint_id,
    tags: ["original", "copied"],
    writes: [],
  })
  f.removeOriginalAgent()
  await expect(get(copy.thread_id)).rejects.toMatchObject({ code: "not_found" })
}, 30_000)

it("rolls back a failed destination admission and never overwrites the winner", async () => {
  const { f, options, request, registration, count } = await setup()
  const cut = await (await f.store(threadId)).snapshot()
  if (!cut.thread?.headCheckpointId) throw new Error("Missing checkpoint")
  const destinationThreadId = crypto.randomUUID()
  const fork = {
    destinationThreadId,
    checkpointId: cut.thread.headCheckpointId,
    namespace: [],
    revision: cut.revision,
    generation: cut.scope.generation,
  }
  await expect(
    copyProtocolThread(options, request, threadId, fork, async () => {
      throw new Error("failed admission")
    }),
  ).rejects.toThrow("failed admission")
  expect(await registration.openThread(destinationThreadId, false)).toBeUndefined()
  const service = createProtocolThreadService(options)
  await service.create(request, { thread_id: destinationThreadId, metadata: { winner: true } })
  await expect(
    copyProtocolThread(options, request, threadId, fork, async () => {}),
  ).rejects.toMatchObject({ code: "thread_exists" })
  expect((await registration.readThread(destinationThreadId))?.thread.metadata.winner).toBe(true)
  expect(count()).toBe(1)
}, 30_000)

it("keeps recent activity bounded and follows the frozen cursor across real checkpoint fragments", async () => {
  const { service, request, initial } = await setup({ toolCount: 270 })
  const recovery = initial.metadata.b4
  expect(recovery.activity).toHaveLength(256)
  expect(recovery.history.complete).toBe(false)
  let cursor = recovery.history.nextBefore
  expect(cursor).toMatch(/^b4h1\./)
  const ids: string[] = []
  for (let i = 0; i < 2; i++) {
    if (!cursor) throw new Error("Expected next history page")
    const [page] = (await service.history(request, threadId, {
      before: cursor,
      limit: 1,
    })) as readonly B4ThreadState[]
    if (!page) throw new Error("Expected history fragment")
    const meta = page.metadata.b4
    expect(page.checkpoint.checkpoint_id).toBe(recovery.checkpoint?.checkpoint_id)
    expect(meta.lineage.fragmentIndex).toBe(i)
    expect(meta.throughSeq).toEqual(recovery.throughSeq)
    expect(meta.history.anchor).toBe(recovery.history.anchor)
    expect(meta.activity.length).toBeLessThanOrEqual(256)
    ids.push(...meta.activity.filter((item) => item.type === "tool").map((item) => item.id))
    cursor = meta.history.nextBefore
  }
  expect(cursor).toBeNull()
  expect(ids).toEqual(Array.from({ length: 270 }, (_, i) => `item-${i}`))
  const copy = (await service.copy(request, threadId)) as B4Thread
  expect(copy.metadata.b4.activity).toHaveLength(256)
  for (const item of copy.metadata.b4.activity) {
    expect(item.state).toBe("historical")
    expect(item.runId).toBeUndefined()
    expect(item.sourceSeq).toBeLessThanOrEqual(copy.metadata.b4.throughSeq)
  }
}, 30_000)

it("rejects a selected native task that cannot be safely re-parked before exposing the destination", async () => {
  const { f, service, request, registration, options } = await setup({ protectedTask: true })
  const cut = await f.snapshot(threadId)
  const checkpointId = cut.thread?.headCheckpointId
  if (!checkpointId) throw new Error("Expected native checkpoint")
  const destinationThreadId = crypto.randomUUID()
  const fork = {
    checkpointId,
    destinationThreadId,
    revision: cut.revision,
    generation: cut.scope.generation,
    namespace: [],
  }
  let admitted = false
  await expect(
    copyProtocolThread(options, request, threadId, fork, async () => {
      admitted = true
    }),
  ).rejects.toMatchObject({ code: "not_supported" })
  expect(admitted).toBe(false)
  expect(await registration.readThread(destinationThreadId)).toBeUndefined()
  await expect(
    service.patch(request, threadId, { values: { tags: ["hidden"] } }),
  ).rejects.toMatchObject({ code: "not_supported" })
}, 30_000)
