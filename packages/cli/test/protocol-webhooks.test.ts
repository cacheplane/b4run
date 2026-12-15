import { expect, it, vi } from "vitest"
import { createExecutionHost, type ExecutionHostOptions } from "../src/lib/runtime/executor.ts"
import { executionClock } from "../src/lib/runtime/ownership.ts"
import { parkPermissions } from "../src/lib/runtime/permissions.ts"
import { runtimeStorageRegistration } from "../src/lib/runtime/storage-host.ts"
import { createProtocolThreadService } from "../src/lib/runtime/thread-resources.ts"
import type { WebhookService } from "../src/lib/runtime/webhooks.ts"
import { body, fixture, threadId } from "./fixtures/protocol-admission.ts"

const webhook = "https://hooks.example.org/path?token=private"
const submission = body({ thread_id: threadId, if_not_exists: "create", webhook })
async function setup(
  cleanup: (fn: () => Promise<void>) => void,
  invoke: ExecutionHostOptions["invoke"] = async () => ({ values: { ok: true } }),
) {
  const send = vi.fn<WebhookService["transport"]["send"]>().mockResolvedValue({ state: "retry" })
  const validate = vi.fn(async (_url: string) => {})
  const webhooks: WebhookService = {
    maxPending: 1,
    authorize: ({ principal }) => principal?.id === "alice",
    transport: { validate, send },
  }
  const f = await fixture(undefined, undefined, { webhooks })
  let time = Date.now()
  const clock = { ...executionClock, now: () => new Date(time).toISOString() }
  const execute = vi.fn(invoke)
  const worker = () => createExecutionHost({ ...f.authority, webhooks, clock, invoke: execute })
  const host = worker()
  const backend = runtimeStorageRegistration(f.storage)
  const drain = async (owner = host) => {
    await owner.tick()
    await owner.idle()
  }
  const row = async () => (await f.snapshot(threadId)).runs[0]!
  cleanup(async () => {
    try {
      await host.close()
    } finally {
      await f.close()
    }
  })
  return {
    f,
    send,
    validate,
    execute,
    worker,
    host,
    drain,
    backend,
    row,
    advance: (ms: number) => {
      time += ms
    },
  }
}

it("checks caller and destination before reserving capacity, including retries of a submission", async ({
  onTestFinished,
}) => {
  const { f, send, validate, drain, backend } = await setup(onTestFinished)
  await expect(f.service.admit(f.request("bob"), submission)).rejects.toMatchObject({
    code: "permission_denied",
  })
  expect(validate).not.toHaveBeenCalled()
  validate.mockRejectedValueOnce(new Error("private"))
  await expect(f.admit(submission)).rejects.toMatchObject({ code: "invalid_argument" })
  expect(await backend.readThread(threadId)).toBeUndefined()
  const accepted = await f.admit(submission)
  expect((await f.admit(submission)).runId).toBe(accepted.runId)
  await expect(
    f.service.admit(f.request(), { ...submission, webhook: webhook + "2" }),
  ).rejects.toMatchObject({ code: "submission_conflict" })
  const second = { ...submission, thread_id: crypto.randomUUID() }
  await expect(f.admit(second)).rejects.toMatchObject({ code: "capacity_exceeded" })
  expect(await backend.readThread(second.thread_id)).toBeUndefined()
  expect(send).not.toHaveBeenCalled()
  send.mockResolvedValue({ state: "failed" })
  await drain()
  await drain()
  expect(send).toHaveBeenCalledOnce()
  expect((await f.admit(second)).runId).not.toBe(accepted.runId)
})

it("resumes a durable retry on another worker with the same id and frozen result, without re-execution", async ({
  onTestFinished,
}) => {
  const { f, send, execute, drain, worker, advance, row } = await setup(onTestFinished)
  const { runId } = await f.admit(submission)
  let reservation: unknown
  send
    .mockImplementationOnce(async () => {
      reservation = (await row()).metadata.webhook
      return { state: "retry", retryAfterMs: 3500 }
    })
    .mockResolvedValue({ state: "delivered" })
  await drain()
  await drain()
  const second = worker()
  try {
    expect(reservation).toEqual({ state: "pending", attempts: 1 })
    advance(3499)
    await drain(second)
    expect(send).toHaveBeenCalledOnce()
    advance(1)
    await Promise.all([drain(second), drain()])
    expect(send).toHaveBeenCalledTimes(2)
    const payload = send.mock.calls[0]![2]
    expect(send.mock.calls[1]!.slice(0, 3)).toEqual([webhook, runId, payload])
    expect(payload).not.toContain("private")
    expect(JSON.parse(payload)).toMatchObject({
      values: { ok: true },
      run: {
        run_id: runId,
        status: "success",
        metadata: { b4: { webhook: { state: "pending", attempts: 0 } } },
      },
    })
    expect((await row()).metadata.webhook).toEqual({ state: "delivered", attempts: 2 })
    expect(JSON.stringify(await f.snapshot(threadId))).not.toContain("private")
    expect(execute).toHaveBeenCalledOnce()
  } finally {
    await second.close()
  }
})

it("counts five durable attempts with backoff and preserves the successful run", async ({
  onTestFinished,
}) => {
  const { f, send, drain, advance, row } = await setup(onTestFinished)
  await f.admit(submission)
  await drain()
  await drain()
  for (const [i, delay] of [2000, 10000, 60000, 300000].entries()) {
    advance(delay - 1)
    await drain()
    expect(send).toHaveBeenCalledTimes(i + 1)
    advance(1)
    await drain()
  }
  expect(send).toHaveBeenCalledTimes(5)
  expect(await row()).toMatchObject({
    metadata: { webhook: { state: "failed", attempts: 5 } },
    run: { status: "success" },
  })
})

it("expires a temporary callback after restart past ten minutes without another send", async ({
  onTestFinished,
}) => {
  const { f, send, drain, advance, worker, backend } = await setup(onTestFinished)
  const { runId } = await f.service.admit(f.request(), { ...submission, on_completion: "delete" })
  await drain()
  await drain()
  expect(send).toHaveBeenCalledOnce()
  advance(600000)
  const second = worker()
  try {
    await drain(second)
    await drain(second)
    expect(send).toHaveBeenCalledOnce()
    expect(await backend.readThread(threadId)).toBeUndefined()
    expect(await backend.temporary?.readRun(runId)).toMatchObject({
      record: { metadata: { webhook: { state: "failed", attempts: 1 } } },
    })
  } finally {
    await second.close()
  }
})

it("queues the permission segment at the park boundary", async ({ onTestFinished }) => {
  const { f, send, drain } = await setup(onTestFinished, async ({ store, run }) => {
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
    return {}
  })
  await f.admit(submission)
  await drain()
  await drain()
  expect(JSON.parse(send.mock.calls[0]![2])).toMatchObject({
    run: {
      status: "interrupted",
      metadata: { b4: { reason: "permission", continuation: "waiting" } },
    },
  })
})

it("fences a late completion after another worker recovers a reserved attempt", async ({
  onTestFinished,
}) => {
  const { f, send, drain, host, advance, worker, row } = await setup(onTestFinished)
  await f.admit(submission)
  let started!: () => void, release!: () => void
  const entered = new Promise<void>((resolve) => {
    started = resolve
  })
  const blocked = new Promise<void>((resolve) => {
    release = resolve
  })
  send
    .mockImplementationOnce(async () => {
      started()
      await blocked
      return { state: "failed" }
    })
    .mockResolvedValue({ state: "delivered" })
  const successor = worker()
  try {
    await host.tick()
    await vi.waitFor(async () => expect((await row()).metadata.phase).toBe("settled"))
    await host.tick()
    await entered
    const threads = createProtocolThreadService(f.authority)
    await expect(threads.delete(f.request(), threadId)).rejects.toMatchObject({
      code: "thread_busy",
    })
    advance(11999)
    await drain(successor)
    expect(send).toHaveBeenCalledOnce()
    advance(1)
    await drain(successor)
    expect(send).toHaveBeenCalledTimes(2)
  } finally {
    release()
    await host.idle()
    await successor.close()
  }
  expect((await row()).metadata.webhook).toEqual({ state: "delivered", attempts: 2 })
})
