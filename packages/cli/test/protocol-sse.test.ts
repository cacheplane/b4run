import type { RuntimeStore } from "@b4run/sdk/agent-protocol"
import { afterEach, beforeEach, expect, it } from "vitest"
import { drainProtocolStreams } from "../src/lib/dev/protocol/routes-stream.ts"
import { createExecutionHost } from "../src/lib/runtime/executor.ts"
import { createSseFrameParser } from "../src/lib/threads/sse-frames.ts"
import { threadId } from "./fixtures/protocol-admission.ts"
import { protocolTransport } from "./fixtures/protocol-transport.ts"

let t: Awaited<ReturnType<typeof protocolTransport>>
let store: RuntimeStore
beforeEach(async () => {
  t = await protocolTransport()
  await t.start("hello")
  store = await t.f.store(threadId)
})
afterEach(async () => {
  await t.close()
})

function append(namespace: string[], value: string) {
  return store.transaction((tx) =>
    tx.journal.append({
      namespace,
      ownerRunId: null,
      event: {
        type: "event",
        method: "values",
        params: { namespace, data: { value }, timestamp: Date.now() },
      },
    }),
  )
}

function frames(response: Response) {
  const reader = response.body?.getReader()
  if (!reader) throw new Error("Expected response body")
  const decoder = new TextDecoder("utf-8", { fatal: true })
  const parser = createSseFrameParser()
  const queued: ReturnType<typeof parser.push> = []
  const next = async () => {
    while (!queued.length) {
      const { value, done } = await reader.read()
      if (done) throw new Error("Unexpected disconnect")
      // Real HTTP may coalesce writes. Split every byte, including non-BMP codepoints.
      for (const byte of value)
        queued.push(...parser.push(decoder.decode(Uint8Array.of(byte), { stream: true })))
    }
    return queued.shift()
  }
  return { reader, next }
}

it("hydrates exactly at H, replays >H then tails a concurrent append without renumbering", async () => {
  const head = await append([], "before")
  const replay = await append([], "after 🧭")
  const { scope } = await store.snapshot()
  const url = await t.listen()
  const response = await fetch(`${url}/stream`, {
    method: "POST",
    body: JSON.stringify({
      channels: ["values"],
      since: head.seq,
      b4: { v: 1, generation: scope.generation },
    }),
  })
  expect(response.headers.get("content-type")).toContain("text/event-stream")
  const { reader, next } = frames(response)
  try {
    const live = await append([], "live")
    const initial = await next()
    expect(initial).toEqual({
      event: "message",
      data: {
        type: "event",
        method: "values",
        params: head.event.params,
        b4: { v: 1, generation: scope.generation, delivery: "snapshot", throughSeq: head.seq },
      },
    })
    for (const fact of [replay, live]) {
      expect(await next()).toEqual({ event: "message", id: fact.eventId, data: fact.event })
    }
    expect((await store.snapshot()).throughSeq).toBe(live.seq)
  } finally {
    await reader.cancel()
  }
})

it("waits for an in-flight reader transaction after cancellation and before shutdown", async () => {
  const response = await t.post("stream", { channels: ["values"] })
  const { reader, next } = frames(response)
  await next()
  let entered!: () => void
  const started = new Promise<void>((done) => {
    entered = done
  })
  let release!: () => void
  const blocked = new Promise<void>((done) => {
    release = done
  })
  const authorize = t.stream.authorizeAgent
  Object.assign(t.stream, {
    async authorizeAgent(request: Request, id: string) {
      await authorize(request, id)
      entered()
      await blocked
    },
  })
  const pull = reader.read()
  await started
  const settled: string[] = []
  const cancelled = reader.cancel().then(() => settled.push("cancelled"))
  const drained = drainProtocolStreams(t.stream.storage).then(() => settled.push("drained"))
  try {
    await new Promise<void>((done) => setImmediate(done))
    expect(settled).toEqual([])
  } finally {
    release()
    await Promise.all([cancelled, drained])
  }
  expect((await pull).done).toBe(true)
  expect((await t.post("stream", { channels: ["values"] })).status).toBe(503)
})

it("uses namespace components and depth below the matching prefix, with legal sequence gaps", async () => {
  const { throughSeq: since } = await store.snapshot()
  await append(["a/b"], "wrong")
  const first = await append(["a", "b"], "prefix")
  await append(["a", "b", "c", "d"], "too deep")
  const second = await append(["a", "b", "c"], "child")
  const response = await t.post("stream", {
    since,
    channels: ["values"],
    namespaces: [["a", "b"]],
    depth: 1,
  })
  const { reader, next } = frames(response)
  try {
    expect((await next())?.data).toEqual(first.event)
    expect((await next())?.data).toEqual(second.event)
  } finally {
    await reader.cancel()
  }
})

it("rejects unavailable state, generation mismatch and future cursors with authorized bounds", async () => {
  const { throughSeq, scope } = await store.snapshot()
  await append([], "newer")
  for (const options of [
    { since: throughSeq },
    { since: throughSeq + 2 },
    { since: throughSeq, b4: { v: 1, generation: crypto.randomUUID() } },
  ]) {
    const response = await t.post("stream", { channels: ["values"], ...options })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({
      code: "resync_required",
      metadata: {
        b4: { v: 1, generation: scope.generation, oldestSeq: 1, latestSeq: throughSeq + 1 },
      },
    })
  }
  t.f.deny()
  const denied = await t.post("stream", { channels: ["values"], since: throughSeq + 2 })
  expect(denied.status).toBe(404)
  expect(await denied.text()).not.toContain(scope.generation)
})

it("rechecks authority after the join before exposing a new event", async () => {
  const response = await t.post("stream", { channels: ["values"] })
  const { reader, next } = frames(response)
  expect((await next())?.data).toMatchObject({ b4: { delivery: "snapshot" } })
  t.f.removeOriginalAgent()
  await append([], "sensitive")
  const failure = await next()
  expect(failure?.data).toMatchObject({ type: "error", id: null, error: "permission_denied" })
  expect(JSON.stringify(failure)).not.toContain("sensitive")
  expect((await reader.read()).done).toBe(true)
})

it.each([
  { channels: [] },
  { channels: ["unknown"] },
  { since: "2" },
  { since: -1 },
  { depth: 1.5 },
  { namespaces: [null] },
  { b4: { v: 2, generation: threadId } },
])("rejects malformed stream filters before joining: %j", async (bad) => {
  const response = await t.post("stream", { channels: ["tools"], ...bad })
  expect(response.status).toBe(422)
})

it.each(["completed", "failed"] as const)(
  "replays only the committed standard lifecycle for a %s Run",
  async (terminal) => {
    const host = createExecutionHost({
      ...t.f.authority,
      async invoke() {
        if (terminal === "failed") throw new Error("private error")
        return {}
      },
    })
    try {
      await host.tick()
      await host.idle()
      store = await t.f.store(threadId)
      const snapshot = await store.snapshot()
      const runId = snapshot.thread?.currentRunId
      const events = (await store.transaction((tx) => tx.journal.read(0))).filter(
        (row) => row.event.method === "lifecycle",
      )
      expect(events.map((row) => row.event.params.data)).toEqual(
        ["started", "running", terminal].map((event) => ({ event, graphName: "/chat#agent" })),
      )
      const response = await t.post("stream", {
        channels: ["lifecycle"],
        since: 0,
        b4: { v: 1, generation: snapshot.scope.generation },
      })
      const { reader, next } = frames(response)
      try {
        for (const row of events) {
          expect(row.event.b4).toEqual({
            v: 1,
            generation: snapshot.scope.generation,
            runId,
            turnId: runId,
          })
          expect(await next()).toEqual({ event: "message", id: row.eventId, data: row.event })
        }
      } finally {
        await reader.cancel()
      }
    } finally {
      await host.close()
    }
  },
)

it("requires resync instead of scanning an unbounded journal under the Thread lock", async () => {
  await append([], "old baseline")
  await store.transaction(async (tx) => {
    for (let index = 0; index < 65; index++)
      await tx.journal.append({
        ownerRunId: null,
        namespace: ["child"],
        event: {
          type: "event",
          method: "values",
          params: { namespace: ["child"], timestamp: index, data: { index } },
        },
      })
  })
  const { throughSeq: since } = await store.snapshot()
  await append([], "live baseline")
  const response = await t.post("stream", { channels: ["values"], since })
  try {
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: "resync_required" })
  } finally {
    if (!response.bodyUsed) await response.body?.cancel()
  }
})

it("authorizes before reserving capacity and releases a failed hydration", async () => {
  Object.assign(t.stream, { apAttachMaxViewers: 1 })
  const open = (since?: number) =>
    t.post("stream", { channels: ["values"], ...(since !== undefined ? { since } : {}) })
  expect((await open(Number.MAX_SAFE_INTEGER)).status).toBe(409)
  const accepted = await open()
  try {
    expect(accepted.status).toBe(200)
    expect((await open(Number.MAX_SAFE_INTEGER)).status).toBe(429)
    t.f.deny()
    expect((await open()).status).toBe(404)
  } finally {
    await accepted.body?.cancel()
  }
})
