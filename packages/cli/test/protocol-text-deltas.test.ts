import { CooperativeStopError } from "@b4run/sdk"
import { expect, it } from "vitest"
import { groupRunText } from "../src/lib/dev/protocol/text-deltas.ts"

const token = (data: string, messageId = "one") => ({
  type: "token",
  data,
  messageId,
})

it("limits durable writes for an already buffered reply and preserves message boundaries", async () => {
  let read = 0
  async function* source() {
    for (let i = 0; i < 512; i++) {
      read++
      yield token(String(i % 10))
    }
    yield token("second", "two")
    yield { type: "message_end", data: { messageId: "two" } }
    yield token("third", "two")
  }
  const chunks = []
  for await (const chunk of groupRunText(source())) {
    if (chunks.length < 32) expect(read).toBe(chunks.length + 1)
    chunks.push(chunk)
  }
  expect(chunks.slice(-3)).toEqual([
    token("second", "two"),
    { type: "message_end", data: { messageId: "two" } },
    token("third", "two"),
  ])
  const deltas = chunks.slice(0, -3)
  expect(deltas.map((c) => c.data).join("")).toBe("0123456789".repeat(51) + "01")
  expect(deltas.length).toBeLessThan(64)
})

it("publishes before the next token arrives and flushes the prefix before a producer error", async () => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  async function* source() {
    for (let i = 0; i < 32; i++) yield token(".")
    yield token("first")
    yield token(" gap")
    await gate
    yield token(" last")
    throw new Error("interrupted")
  }
  const chunks = groupRunText(source())
  for (let i = 0; i < 32; i++) expect((await chunks.next()).value).toEqual(token("."))
  let text = ""
  try {
    while (text !== "first gap") {
      const next = await chunks.next()
      expect(next.done).toBe(false)
      if (!next.done) text += next.value.data
    }
  } finally {
    release()
  }
  expect(await chunks.next()).toEqual({ done: false, value: token(" last") })
  await expect(chunks.next()).rejects.toThrow("interrupted")
})

it("keeps the already published prefix on cooperative Stop without flushing the pending tail", async () => {
  async function* source() {
    for (let i = 0; i < 32; i++) yield token("x")
    yield token("pending")
    throw new CooperativeStopError()
  }
  const chunks = groupRunText(source())
  for (let i = 0; i < 32; i++) expect((await chunks.next()).value).toEqual(token("x"))
  await expect(chunks.next()).rejects.toThrow(CooperativeStopError)
})
