import { mkdtempSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { createFakeWorker, type FakeWorker } from "./fake-worker.ts"

let dir: string
let fake: FakeWorker
afterEach(async () => {
  await fake?.close()
  rmSync(dir, { recursive: true, force: true })
})

async function sseEvents(response: Response): Promise<string[]> {
  const text = await response.text()
  return text
    .split("\n\n")
    .filter((block) => block.startsWith("event:"))
    .map((block) => block.split("\n")[0]?.slice("event: ".length) ?? "")
}

const post = (url: string, body: unknown) =>
  fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })

describe("fake worker", () => {
  it("parks on the export gate and writes the receipt on resume once", async () => {
    dir = mkdtempSync(join(tmpdir(), "fake-worker-"))
    fake = await createFakeWorker({ outboxDir: dir })
    const created = await post(`${fake.baseUrl}/threads`, {})
    const { thread_id } = (await created.json()) as { thread_id: string }

    const run = await post(`${fake.baseUrl}/runs/stream`, {
      thread_id,
      agent_id: "/fix#agent",
      input: { messages: [{ role: "user", content: "go" }] },
    })
    expect(await sseEvents(run)).toEqual(["metadata", "custom", "custom", "end"])

    const thread = (await (await fetch(`${fake.baseUrl}/threads/${thread_id}`)).json()) as {
      status: string
    }
    expect(thread.status).toBe("interrupted")
    const {
      metadata: {
        b4: { pending },
      },
    } = (await (await fetch(`${fake.baseUrl}/threads/${thread_id}`)).json()) as {
      metadata: {
        b4: {
          pending: {
            runId: string
            data: {
              b4: { pausedGeneration: string }
              payload: { request: { detail: { toolName: string } } }
            }
          }[]
        }
      }
    }
    expect(pending).toHaveLength(1)
    expect(pending[0]?.data.payload.request.detail.toolName).toBe("exportForReview")
    const resumed = await post(`${fake.baseUrl}/runs/stream`, {
      thread_id,
      agent_id: "/fix#agent",
      input: { decision: "once" },
      metadata: {
        b4: {
          expected: {
            runId: pending[0]?.runId,
            pausedGeneration: pending[0]?.data.b4.pausedGeneration,
          },
        },
      },
    })
    expect(resumed.status).toBe(200)
    await resumed.text()
    expect(readdirSync(dir)).toEqual([`${fake.digest}.json`])
    expect(
      fake.requests.filter(
        (r) => r.path === "/runs/stream" && !!(r.body as { metadata?: unknown })?.metadata,
      ),
    ).toHaveLength(1)
  })

  it("returns the documented errors", async () => {
    dir = mkdtempSync(join(tmpdir(), "fake-worker-"))
    fake = await createFakeWorker({ outboxDir: dir })
    expect((await fetch(`${fake.baseUrl}/threads/nope`)).status).toBe(404)
    expect((await fetch(`${fake.baseUrl}/runs/nope/cancel`, { method: "POST" })).status).toBe(404)
    const created = await post(`${fake.baseUrl}/threads`, {})
    const { thread_id } = (await created.json()) as { thread_id: string }
    expect(fake.thread(thread_id)?.runId).toBeNull()
    const badResume = await post(`${fake.baseUrl}/runs/stream`, {
      thread_id,
      agent_id: "/fix#agent",
      metadata: {
        b4: { expected: { runId: crypto.randomUUID(), pausedGeneration: crypto.randomUUID() } },
      },
    })
    expect(badResume.status).toBe(409)
    expect(
      ((await badResume.json()) as { error: { details: { code: string } } }).error.details.code,
    ).toBe("interrupt_mismatch")
  })

  it("cancels a hanging run in band", async () => {
    dir = mkdtempSync(join(tmpdir(), "fake-worker-"))
    fake = await createFakeWorker({ outboxDir: dir, run: "hang" })
    const created = await post(`${fake.baseUrl}/threads`, {})
    const { thread_id } = (await created.json()) as { thread_id: string }
    const streamPromise = post(`${fake.baseUrl}/runs/stream`, {
      thread_id,
      agent_id: "/fix#agent",
      input: {},
    }).then((r) => r.text())
    await fake.waitForRunStart(thread_id)
    const cancel = await fetch(`${fake.baseUrl}/runs/${fake.thread(thread_id)?.runId}/cancel`, {
      method: "POST",
    })
    expect(cancel.status).toBe(204)
    expect(await streamPromise).toContain('"status":"interrupted"')
  })
})
