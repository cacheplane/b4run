import type { AspMessagesData, B4Thread, RuntimeStore } from "@b4run/sdk/agent-protocol"
import { expect, it } from "vitest"
import { openSubscription } from "../src/lib/dev/protocol/subscriptions.ts"
import { createProtocolThreadService } from "../src/lib/runtime/thread-resources.ts"
import { threadId } from "./fixtures/protocol-admission.ts"
import { protocolTransport } from "./fixtures/protocol-transport.ts"

async function expire(store: RuntimeStore) {
  const now = new Date(Date.now() + 25 * 3600_000).toISOString()
  await store.transaction((tx) => tx.retain!(now))
  expect(await store.transaction((tx) => tx.journal.read(0))).toEqual([])
}

it("expires raw replay while retaining open activity, current hydration and a continuous live tail", async () => {
  const t = await protocolTransport()
  try {
    const { result } = await t.start({ messages: [{ id: "user", role: "user", content: "hi" }] })
    const store = await t.f.store(threadId)
    const threads = createProtocolThreadService(t.f.authority)
    const get = async () => (await threads.get(t.f.request(), threadId)) as B4Thread
    const append = (data: AspMessagesData) =>
      store.transaction((tx) =>
        tx.journal.append({
          ownerRunId: result.runId,
          namespace: [],
          event: {
            type: "event",
            method: "messages",
            params: { namespace: [], timestamp: 1, data },
          },
        }),
      )
    await append({ event: "message-start", id: "draft", role: "ai" })
    const last = await append({
      event: "content-block-start",
      index: 0,
      content: { type: "text", text: "part" },
    })
    const before = await get()
    await expire(store)
    const current = await get()
    expect(current.messages).toEqual(before.messages)
    expect(current.metadata.b4.activity).toEqual(before.metadata.b4.activity)
    expect(current.metadata.b4.retention).toMatchObject({
      oldestSeq: last.seq,
      latestSeq: last.seq,
    })
    const expired = await t.post("stream", { channels: ["messages"], since: 0 })
    expect(expired.status).toBe(409)
    expect(await expired.json()).toMatchObject({
      code: "resync_required",
      metadata: { b4: { oldestSeq: last.seq, latestSeq: last.seq } },
    })
    const live = await openSubscription(
      t.stream,
      t.f.request(),
      threadId,
      { channels: ["values", "messages"], since: last.seq },
      t.shutdown.signal,
    )
    expect(live.baseline?.b4.throughSeq).toBe(last.seq)
    const next = await append({
      event: "content-block-delta",
      index: 0,
      delta: { type: "text-delta", text: "ial" },
    })
    expect(await live.next()).toEqual(next.event)
    const after = await get()
    expect(after.messages?.at(-1)).toMatchObject({ id: "draft", content: [{ text: "partial" }] })
    expect(after.metadata.b4.retention).toMatchObject({ oldestSeq: next.seq, latestSeq: next.seq })
    const lost = await append({ event: "message-finish" })
    await expire(store)
    await expect(live.next()).rejects.toMatchObject({
      code: "resync_required",
      options: { replay: { oldestSeq: lost.seq, latestSeq: lost.seq } },
    })
  } finally {
    await t.close()
  }
})

it("replays from a compacted snapshot when a fact arrives before subscribe", async () => {
  const t = await protocolTransport()
  try {
    const { result } = await t.start("hello")
    const store = await t.f.store(threadId)
    await expire(store)
    const threads = createProtocolThreadService(t.f.authority)
    const thread = (await threads.get(t.f.request(), threadId)) as B4Thread
    const { generation, throughSeq: since } = thread.metadata.b4
    const next = await store.transaction((tx) =>
      tx.journal.append({
        ownerRunId: result.runId,
        namespace: [],
        event: {
          type: "event",
          method: "messages",
          params: {
            namespace: [],
            timestamp: Date.now(),
            data: { event: "message-start", id: "answer", role: "ai" },
          },
        },
      }),
    )
    const replay = await openSubscription(
      t.stream,
      t.f.request(),
      threadId,
      { channels: ["messages"], since, b4: { v: 1, generation } },
      t.shutdown.signal,
    )
    expect(replay.baseline).toBeUndefined()
    expect(await replay.next()).toEqual(next.event)
    for (const filter of [
      { channels: ["messages"], since: since - 1 },
      { channels: ["values", "messages"], since },
    ]) {
      const response = await t.post("stream", filter)
      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({
        code: "resync_required",
        metadata: { b4: { generation, oldestSeq: next.seq, latestSeq: next.seq } },
      })
    }
  } finally {
    await t.close()
  }
})

it.each([0, 32])(
  "services a queued disconnect during replay with %i filtered events",
  async (skip) => {
    const t = await protocolTransport()
    try {
      const { result } = await t.start("hello")
      const store = await t.f.store(threadId)
      const controller = new AbortController()
      const disconnected = new Error("client disconnected")
      let queueDisconnect = false
      const replay = await openSubscription(
        {
          ...t.stream,
          async authorizeAgent(request, id) {
            await t.stream.authorizeAgent(request, id)
            if (queueDisconnect) {
              queueDisconnect = false
              setImmediate(() => controller.abort(disconnected))
            }
          },
        },
        t.f.request(),
        threadId,
        { channels: ["custom:visible"] },
        controller.signal,
      )
      await store.transaction(async (tx) => {
        for (let i = 0; i < skip + 2; i++) {
          await tx.journal.append({
            ownerRunId: result.runId,
            namespace: [],
            event: {
              type: "event",
              method: "custom",
              params: {
                namespace: [],
                timestamp: Date.now(),
                data: { name: i < skip ? "hidden" : "visible", payload: { i } },
              },
            },
          })
        }
      })
      // Queue I/O during the first read. Both another matching pull and a full page of
      // filtered events must yield before opening the next authorized transaction.
      queueDisconnect = true
      if (!skip) expect((await replay.next())?.method).toBe("custom")
      await expect(replay.next()).rejects.toBe(disconnected)
    } finally {
      await t.close()
    }
  },
)
