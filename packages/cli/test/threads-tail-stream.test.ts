import { expect, it, vi } from "vitest"
import { consumeAttachStream } from "../src/lib/threads/tail-stream.ts"

const generation = crypto.randomUUID(),
  runId = crypto.randomUUID()
const selection = { generation, runId, throughSeq: 1 }
function frame(
  seq: number,
  method: string,
  data: unknown,
  run: string = runId,
  gen: string = generation,
) {
  const eventId = `b4e1.${gen}.${seq}`
  const event = {
    type: "event",
    method,
    eventId,
    seq,
    b4: { v: 1, generation: gen, runId: run, turnId: run },
    params: { namespace: [], timestamp: Date.now(), data },
  }
  return `id: ${eventId}\nevent: message\ndata: ${JSON.stringify(event)}\n\n`
}
const token = (seq: number, text: string) =>
  frame(seq, "messages", {
    event: "content-block-delta",
    index: 0,
    delta: { type: "text-delta", text },
  })
const settled = (seq: number, run: string = runId) =>
  frame(
    seq,
    "custom",
    {
      name: "b4.run",
      payload: { runId: run, phase: "settled", status: "success", reason: "completed" },
    },
    run,
  )
function feed(text: string, split = false) {
  const bytes = new TextEncoder().encode(text)
  return new ReadableStream<Uint8Array>({
    start(output) {
      if (split) for (const byte of bytes) output.enqueue(Uint8Array.of(byte))
      else output.enqueue(bytes)
      output.close()
    },
  })
}
it.each([false, true])(
  "renders text without duplicates across UTF-8 splits and filtered gaps (%s)",
  async (split) => {
    const text =
      token(1, "old") +
      token(3, "hel") +
      token(3, "hel") +
      settled(4, "other") +
      token(7, "lo 👋") +
      settled(8) +
      token(9, "ignored")
    const write = vi.fn()
    const result = await consumeAttachStream({
      ...selection,
      body: feed(`retry: 1000\n\n${text}`, split),
      write,
    })
    expect(result).toEqual({ outcome: "done", retryMs: 1000 })
    expect(write.mock.calls.flat().join("")).toBe("hello 👋\n[outcome] success completed\n")
  },
)

it("cancels and releases the reader when output fails", async () => {
  const cancel = vi.fn()
  const body = new ReadableStream({
    start(c) {
      c.enqueue(new TextEncoder().encode(token(2, "oops")))
    },
    cancel,
  })
  await expect(
    consumeAttachStream({
      ...selection,
      body,
      write() {
        throw new Error("sink")
      },
    }),
  ).rejects.toThrow("sink")
  expect(cancel).toHaveBeenCalledOnce()
  expect(body.locked).toBe(false)
})

it.each([
  "data: broken\n\n",
  frame(2, "custom", {}, runId, "different"),
  token(2, "x").replace(/^id: .*\n/, ""),
])("refuses malformed or mismatched identities (%s)", async (text) => {
  const write = vi.fn()
  expect(await consumeAttachStream({ ...selection, body: feed(text + settled(3)), write })).toEqual(
    { outcome: "detached", reason: "resync_required" },
  )
  expect(write).not.toHaveBeenCalled()
})

it("does not infer completion from EOF or ASP errors", async () => {
  const write = vi.fn()
  expect(await consumeAttachStream({ ...selection, body: feed(token(2, "hi")), write })).toEqual({
    outcome: "truncated",
  })
  const error =
    'data: {"type":"error","id":null,"error":"invalid_argument","message":"slow","meta":{"b4":{"v":1,"code":"capacity_exceeded"}}}\n\n'
  expect(await consumeAttachStream({ ...selection, body: feed(error), write })).toEqual({
    outcome: "detached",
    reason: "capacity_exceeded",
  })
})
it("reports cancellation, and refuses an unknown terminal status", async () => {
  const write = vi.fn()
  const end = (status: string) =>
    frame(2, "custom", {
      name: "b4.run",
      payload: { runId, phase: "settled", status, reason: "user_stop" },
    })
  expect(
    await consumeAttachStream({ ...selection, body: feed(end("interrupted")), write }),
  ).toEqual({ outcome: "done" })
  expect(write).toHaveBeenCalledWith("[outcome] interrupted user_stop\n")
  write.mockClear()
  expect(await consumeAttachStream({ ...selection, body: feed(end("unknown")), write })).toEqual({
    outcome: "detached",
    reason: "resync_required",
  })
  expect(write).not.toHaveBeenCalled()
})

it("emits raw message frames with durable IDs in JSON mode", async () => {
  const write = vi.fn()
  await consumeAttachStream({ ...selection, body: feed(settled(4)), json: true, write })
  expect(JSON.parse(write.mock.calls[0]?.[0])).toMatchObject({
    event: "message",
    id: `b4e1.${generation}.4`,
    data: { seq: 4 },
  })
})
