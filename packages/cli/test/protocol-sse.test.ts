import type { RuntimeStore } from "@b4run/sdk/agent-protocol"
import { afterEach, beforeEach, expect, it } from "vitest"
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
