import { expect, it } from "vitest"
import { parseStateFrame } from "../src/lib/threads/attach-state.ts"

const threadId = crypto.randomUUID()
const generation = crypto.randomUUID()
const b4 = {
  v: 1,
  generation,
  throughSeq: 5,
  eventId: `b4e1.${generation}.5`,
  pending: [],
  activity: [],
  history: { complete: true },
  run: null,
}
const thread = { thread_id: threadId, status: "idle", metadata: { b4 } }

it("reads a durable Thread with a generation-bound watermark", () => {
  expect(parseStateFrame(thread, threadId)).toMatchObject({
    live: false,
    throughSeq: 5,
    generation,
    messages: [],
  })
  expect(
    parseStateFrame(
      { ...thread, metadata: { b4: { ...b4, throughSeq: 0, eventId: null } } },
      threadId,
    ),
  ).toMatchObject({ throughSeq: 0 })
})

it("selects the precise active Run, with history coverage and pending prompts", () => {
  const run = { phase: "running", status: "pending", runId: crypto.randomUUID() }
  const pending = [{ data: { interruptId: "i", payload: {} } }]
  const metadata = { b4: { ...b4, run, pending, history: { complete: false } } }
  expect(parseStateFrame({ ...thread, metadata }, threadId)).toMatchObject({
    live: true,
    run,
    pending,
    complete: false,
  })
})

it("fails closed on malformed, foreign or inconsistent snapshots", () => {
  expect(parseStateFrame({}, threadId)).toBeUndefined()
  expect(parseStateFrame(thread, "other")).toBeUndefined()
  for (const change of [
    { eventId: null },
    { throughSeq: -1 },
    { pending: null },
    { run: {} },
    { run: { runId: crypto.randomUUID(), phase: "settled", status: "unknown" } },
    { v: 2 },
  ])
    expect(
      parseStateFrame({ ...thread, metadata: { b4: { ...b4, ...change } } }, threadId),
    ).toBeUndefined()
})
