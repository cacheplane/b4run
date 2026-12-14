import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { decode } from "@ag-ui/proto"
import { afterEach, expect, it } from "vitest"
import { startRuntimeServer } from "../src/lib/dev/runtime-server.ts"
import { headerAuth } from "./helpers/header-auth.ts"

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
})

async function boot() {
  const appRoot = await mkdtemp(join(import.meta.dirname, "../.protocol-agui-"))
  cleanup.push(() => rm(appRoot, { recursive: true, force: true, maxRetries: 5 }))
  await writeFile(join(appRoot, "package.json"), '{"type":"module"}')
  await writeFile(join(appRoot, "b4.config.ts"), "export default {}")
  for (const [kind, source] of Object.entries({
    workflow: "export const workflow = async (input) => input",
    graph: "export const graph = { invoke: async (input) => input }",
    chain: "export const chain = { invoke: async (input) => input }",
    agent:
      "export const agent = { invoke: async () => ({ messages: [{role:'assistant',content:'done'}] }) }",
  })) {
    const dir = join(appRoot, "src/app", kind)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, "index.ts"), source)
  }
  const server = await startRuntimeServer({
    appRoot,
    auth: headerAuth("x-actor"),
    threadAccess: {
      fallback: (request) =>
        request.principal?.id === "denied" ? { decision: "deny" } : { decision: "allow" },
    },
    host: "127.0.0.1",
    port: 0,
  })
  cleanup.push(server.close)
  return (
    path: string,
    body?: unknown,
    accept = "text/event-stream",
    method = body ? "POST" : "GET",
    actor = "alice",
  ) =>
    fetch(server.url + path, {
      method,
      signal: AbortSignal.timeout(10000),
      headers: { accept, "content-type": "application/json", "x-actor": actor },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
}

const native = {
  threadId: "a native/💬",
  runId: "run #1",
  context: [],
  tools: [],
  forwardedProps: {},
  state: {},
  messages: [{ role: "user", id: "m1", content: "hello" }],
}
const lookup = {
  metadata: { "b4.submissionId": native.runId, "b4.submissionKind": "agui" },
}
const proto = "application/vnd.ag-ui.event+proto"

it("correlates duplicate accepted POSTs with one durable run, including arbitrary native IDs", async () => {
  const send = await boot()
  const path = "/agui/%2Fworkflow%23workflow"
  const first = await send(path, native)
  expect(first.status).toBe(200)
  const wire = await first.text()
  expect(wire).toContain(native.threadId)
  expect(wire.match(/RUN_FINISHED/g)).toHaveLength(1)
  const again = await send(path, native)
  expect(again.status).toBe(409)
  const conflict = (await again.json()) as {
    metadata: { b4: { receipt: { runId: string }; threadId: string } }
  }
  expect(conflict).toMatchObject({
    code: "submission_already_accepted",
    metadata: {
      b4: {
        receipt: {
          submissionKind: "agui",
          submissionId: native.runId,
          replayed: true,
        },
      },
    },
  })
  const [run] = (await (await send("/runs/search", lookup)).json()) as [
    { thread_id: string; metadata: { b4: { generation: string } } },
  ]
  expect(run).toMatchObject({
    run_id: conflict.metadata.b4.receipt.runId,
    status: "success",
    thread_id: conflict.metadata.b4.threadId,
  })
  expect(await (await send(path, { ...native, state: { other: true } })).json()).toMatchObject({
    code: "submission_conflict",
  })
  expect(await (await send("/runs/search", {})).json()).toHaveLength(1)
  expect(
    (await send("/threads/" + run.thread_id, undefined, "application/json", "DELETE")).status,
  ).toBe(204)
  const replacement = await send(path, native)
  expect(replacement.status).toBe(200)
  await replacement.text()
  const [after] = (await (await send("/runs/search", lookup)).json()) as [
    { thread_id: string; metadata: { b4: { generation: string } } },
  ]
  expect(after.metadata.b4.generation).not.toBe(run.metadata.b4.generation)
}, 20000)

it.each(["workflow", "chain", "graph", "agent"])(
  "uses the exact canonical Thread and original wire IDs for %s",
  async (kind) => {
    const send = await boot()
    const thread_id = crypto.randomUUID()
    expect((await send("/threads", { thread_id })).ok).toBe(true)
    for (const accept of ["text/event-stream", proto]) {
      const body = {
        ...native,
        threadId: thread_id,
        runId: accept,
        messages: [{ ...native.messages[0], id: accept }],
      }
      const response = await send(
        "/agui/" + encodeURIComponent("/" + kind + "#" + kind),
        body,
        accept,
      )
      expect(response.status).toBe(200)
      expect(response.headers.get("content-type")).toBe(accept)
      const events = []
      if (accept === proto) {
        const bytes = new Uint8Array(await response.arrayBuffer())
        for (let i = 0; i < bytes.length; ) {
          const size = new DataView(bytes.buffer, i).getUint32(0)
          events.push(decode(bytes.slice(i + 4, i + 4 + size)))
          i += size + 4
        }
      } else
        for (const line of (await response.text()).split("\n"))
          if (line.startsWith("data: ")) events.push(JSON.parse(line.slice(6)))
      expect(events[0]).toMatchObject({
        type: "RUN_STARTED",
        threadId: thread_id,
        runId: accept,
      })
      expect(events.at(-1)).toMatchObject({
        type: "RUN_FINISHED",
        outcome: { type: "success" },
      })
    }
    expect(await (await send("/runs/search", { thread_id })).json()).toHaveLength(2)
  },
  20000,
)

it("separates non-UUID aliases by principal and agent, and conceals denied resume targets", async () => {
  const send = await boot()
  const path = "/agui/%2Fgraph%23graph"
  const targets = new Set<string>()
  for (const [route, actor] of [
    [path, "alice"],
    [path, "bob"],
    ["/agui/%2Fworkflow%23workflow", "alice"],
  ] as const) {
    const post = () => send(route, native, "text/event-stream", "POST", actor)
    const first = await post()
    expect(first.status).toBe(200)
    await first.text()
    const again = await post()
    expect(again.status).toBe(409)
    targets.add(
      ((await again.json()) as { metadata: { b4: { threadId: string } } }).metadata.b4.threadId,
    )
  }
  expect(targets.size).toBe(3)
  const empty = crypto.randomUUID()
  expect((await send("/threads", { thread_id: empty })).ok).toBe(true)
  for (const threadId of [empty, crypto.randomUUID(), ...targets]) {
    const denied = await send(
      path,
      { ...native, threadId, resume: [{ interruptId: "not-a-prompt", status: "cancelled" }] },
      "application/json",
      "POST",
      "denied",
    )
    expect(denied.status).toBe(404)
    expect(await denied.json()).toMatchObject({ code: "not_found" })
  }
}, 20000)
