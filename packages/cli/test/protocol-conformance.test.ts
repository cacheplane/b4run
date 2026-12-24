import { execFileSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import { readFileSync } from "node:fs"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { Ajv2020 } from "ajv/dist/2020.js"
import { fullFormats } from "ajv-formats/dist/formats.js"
import { afterAll, beforeAll, expect, it } from "vitest"
import WebSocket from "ws"
import { z } from "zod"
import { frameEncoder } from "../src/lib/dev/protocol/rest-frame.ts"
import { startRuntimeServer } from "../src/lib/dev/runtime-server.ts"

// Use upstream schemas directly. The SDK's generated validators are also
// used by the server and would miss regressions shared by both sides.
function fixture(name: string) {
  return JSON.parse(
    readFileSync(
      new URL(`../../../test/agent-protocol/fixtures/${name}.json`, import.meta.url),
      "utf8",
    ),
  )
}
const upstream = fixture("upstream/openapi")
const client = JSON.parse(
  execFileSync(
    process.execPath,
    [fileURLToPath(new URL("../../../test/agent-protocol/openapi.mjs", import.meta.url))],
    { encoding: "utf8" },
  ),
)
const correction = fixture("corrections").operations[0]
const validator = new Ajv2020({ strict: false, formats: fullFormats, allErrors: true })
function validate(schema: object, value: unknown, components = upstream.components) {
  const check = validator.compile({ components, ...schema })
  return check(value) ? [] : check.errors
}

let root: string
let server: Awaited<ReturnType<typeof startRuntimeServer>>
beforeAll(async () => {
  root = await mkdtemp(join(import.meta.dirname, "../.protocol-conformance-"))
  const dir = join(root, "src/app/echo")
  await mkdir(dir, { recursive: true })
  await writeFile(join(root, "package.json"), '{"type":"module"}')
  await writeFile(join(root, "b4.config.ts"), "export default {}")
  await writeFile(
    join(dir, "index.ts"),
    `
    import { existsSync } from "node:fs"
    import { setTimeout as sleep } from "node:timers/promises"
    export async function workflow(input) {
      for (let i = 0; i < 400 && input.hold && !existsSync(input.hold); i++) await sleep(25)
      return input
    }
  `,
  )
  server = await startRuntimeServer({ appRoot: root, host: "127.0.0.1", port: 0 })
}, 30000)
afterAll(async () => {
  await server?.close()
  if (root) await rm(root, { recursive: true, force: true, maxRetries: 5 })
})

const runIdentity = z.object({ run_id: z.uuid() })
const threadIdentity = z.object({ thread_id: z.uuid() })
const thread = "/threads/{thread_id}"
const run = "/runs/{run_id}"
const observer = `${run}/stream`
const visited = new Set<string>()
const rejected = new Set<string>()

async function send(
  method: string,
  path: string,
  options: {
    body?: object
    id?: string
    query?: string
    status?: number
    accept?: string
  } = {},
) {
  const { body, status = 200, id, query = "", accept } = options
  const label = `${method} ${path}`
  const operation = upstream.paths[path][method.toLowerCase()]
  const target = server.url + path.replace(/\{\w+\}/, () => encodeURIComponent(id ?? "")) + query
  const response = operation.responses[status]
  expect(response, label).toBeDefined()
  if (body && status < 400) {
    const schema = operation.requestBody.content["application/json"].schema
    const errors = validate(schema, body)
    if (path === "/runs" || path === "/runs/stream") {
      expect(
        errors?.map((e) => e.params.missingProperty),
        label,
      ).toEqual(correction.expected)
      expect(validate(schema, body, client.components), label).toEqual([])
    } else expect(errors, label).toEqual([])
  }
  if (status === 101) {
    const ws = new WebSocket(target.replace(/^http:/, "ws:"), { handshakeTimeout: 5000 })
    try {
      await once(ws, "open")
    } finally {
      ws.terminate()
    }
    visited.add(label)
    return
  }
  const res = await fetch(target, {
    method,
    signal: AbortSignal.timeout(10000),
    headers: { "content-type": "application/json", ...(accept ? { accept } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  expect(res.status, label).toBe(status)
  if (res.ok) visited.add(label)
  else rejected.add(label)
  if (status === 204) {
    expect(await res.text(), label).toBe("")
    return
  }
  const media = res.headers.get("content-type")?.split(";")[0]
  if (path === observer && status === 200 && accept === "text/event-stream") {
    expect(media, label).toBe(accept)
  } else expect(Object.keys(response.content), label).toContain(media)
  if (media === "application/json") {
    const result = await res.json()
    expect(validate(response.content[media].schema, result), label).toEqual([])
    return result
  }
  expect(media, label).toBe("text/event-stream")
  if (path === `${thread}/stream`) {
    if (!res.body) throw new Error("Missing thread stream")
    const reader = res.body.getReader()
    try {
      expect((await reader.read()).value?.length).toBeGreaterThan(0)
    } finally {
      await reader.cancel()
    }
  } else {
    const events = [...(await res.text()).matchAll(/^event: (.+)$/gm)].map((m) => m[1])
    expect(events, label).toEqual(
      path === observer ? ["metadata", "end"] : ["metadata", "values", "end"],
    )
  }
}

it("exercises every pinned operation against a live SQLite host", async () => {
  const agent_id = "/echo#workflow"
  const id = randomUUID()
  const start = { thread_id: id, agent_id, input: { ok: true } }
  await send("POST", "/agents/search", { body: {} })
  await send("GET", "/agents/{agent_id}", { id: agent_id })
  await send("GET", "/agents/{agent_id}/schemas", { id: agent_id })
  expect(await send("POST", "/threads", { body: { thread_id: id } })).toMatchObject({
    thread_id: id,
  })
  await send("POST", "/threads/search", { body: {} })
  await send("GET", thread, { id })
  await send("PATCH", thread, { id, body: { metadata: { color: "blue" } } })
  const { run_id } = runIdentity.parse(await send("POST", "/runs", { body: start }))
  await send("GET", `${run}/wait`, { id: run_id })
  await send("GET", run, { id: run_id })
  await send("GET", observer, { id: run_id, accept: "text/event-stream" })
  await send("GET", observer, { id: run_id, accept: "application/json" })
  await send("POST", "/runs/search", { body: { thread_id: id } })
  await send("POST", "/runs/wait", { body: start })
  await send("GET", `${thread}/history`, { id })
  const copy = await send("POST", `${thread}/copy`, { id })
  const command = await send("POST", `${thread}/commands`, {
    id,
    body: { method: "state.get", id: 1, params: { namespace: [] } },
  })
  expect(command).toMatchObject({ type: "success", id: 1 })
  await send("POST", `${thread}/stream`, {
    id,
    body: { channels: ["lifecycle"], namespaces: [[]], since: 0 },
  })
  await send("GET", `${thread}/stream`, { id, status: 101 })
  const hold = join(root, "release")
  try {
    const running = await send("POST", "/runs", {
      body: { ...start, thread_id: randomUUID(), if_not_exists: "create", input: { hold } },
    })
    await send("POST", `${run}/cancel`, {
      id: runIdentity.parse(running).run_id,
      query: "?wait=true&action=interrupt",
      status: 204,
    })
  } finally {
    await writeFile(hold, "")
  }
  await send("DELETE", run, { id: run_id, status: 204 })
  await send("POST", "/runs/stream", { body: { ...start, stream_mode: ["values"] } })
  await send("DELETE", thread, { id: threadIdentity.parse(copy).thread_id, status: 204 })
  const addr = { namespace: ["audit"], key: "color" }
  await send("PUT", "/store/items", { status: 204, body: { ...addr, value: { name: "green" } } })
  await send("GET", "/store/items", { query: "?key=color&namespace=audit" })
  await send("POST", "/store/items/search", { body: { namespace_prefix: ["audit"] } })
  await send("POST", "/store/namespaces", { body: {} })
  await send("DELETE", "/store/items", { body: addr, status: 204 })
  const expected = Object.entries(upstream.paths).flatMap(([path, ops]) =>
    Object.keys(ops as object).map((verb) => `${verb.toUpperCase()} ${path}`),
  )
  expect(visited).toEqual(new Set(expected))
}, 30000)

it("validates errors against each operation's upstream response schema", async () => {
  const missing = { id: randomUUID(), status: 404 }
  await send("GET", "/agents/{agent_id}", { id: "missing", status: 404 })
  await send("GET", "/agents/{agent_id}/schemas", { id: "missing", status: 404 })
  await send("POST", "/agents/search", { body: { limit: -1 }, status: 422 })
  await send("GET", thread, missing)
  await send("PATCH", thread, { ...missing, body: { metadata: {} } })
  await send("DELETE", thread, missing)
  await send("GET", `${thread}/history`, missing)
  await send("POST", `${thread}/copy`, missing)
  await send("GET", run, missing)
  await send("GET", observer, missing)
  await send("DELETE", run, missing)
  await send("GET", `${run}/wait`, missing)
  await send("POST", `${run}/cancel`, missing)
  await send("POST", "/runs/search", { body: { limit: -1 }, status: 422 })
  for (const path of ["/runs", "/runs/stream"])
    await send("POST", path, { body: { agent_id: "nonexistent", input: {} }, status: 404 })
  await send("PUT", "/store/items", { body: {}, status: 422 })
  await send("DELETE", "/store/items", { body: {}, status: 422 })
  for (const path of ["/store/items/search", "/store/namespaces"])
    await send("POST", path, { body: { limit: -1 }, status: 422 })
  await send("GET", "/store/items", { query: "?key=absent&namespace=audit", status: 404 })
  await send("POST", "/runs/wait", { body: { agent_id: "nonexistent", input: {} }, status: 404 })
  await send("POST", "/threads/search", { body: { limit: -1 }, status: 422 })
  await send("POST", "/threads", { body: { thread_id: "bogus" }, status: 422 })
  const active = Object.entries(client.paths).flatMap(([path, ops]) =>
    Object.entries(ops as Record<string, { deprecated?: boolean }>)
      .filter(([, op]) => !op.deprecated)
      .map(([verb]) => `${verb.toUpperCase()} ${path}`),
  )
  expect(active).toHaveLength(24)
  expect(rejected).toEqual(new Set(active))
}, 20000)
it("streams a JSON observer incrementally while preserving default SSE and the creation stream", async () => {
  const hold = join(root, "json-observer")
  const body = {
    agent_id: "/echo#workflow",
    thread_id: randomUUID(),
    if_not_exists: "create",
    input: { hold },
  }
  const { run_id } = runIdentity.parse(await send("POST", "/runs", { body }))
  const url = `${server.url}/runs/${run_id}/stream`
  const observe = (accept: string) =>
    fetch(url, {
      headers: { accept },
      signal: AbortSignal.timeout(10000),
    })
  const live = await observe("text/event-stream;q=0.3, application/json")
  try {
    expect(live.headers.get("content-type")).toMatch(/^application\/json/)
    expect(live.headers.get("vary")?.toLowerCase()).toContain("accept")
    if (!live.body) throw new Error("Missing JSON body")
    const reader = live.body.pipeThrough(new TextDecoderStream()).getReader()
    let text = ""
    while (!text.includes('"metadata"')) {
      const next = await reader.read()
      if (next.done) throw new Error("No opening metadata before settlement")
      text += next.value
    }
    await writeFile(hold, "")
    for (;;) {
      const next = await reader.read()
      if (next.done) break
      text += next.value
    }
    const frames = JSON.parse(text)
    const success = client.paths[observer].get.responses["200"]
    expect(validate(success.content["application/json"].schema, frames, client.components)).toEqual(
      [],
    )
    expect(frames.map((frame: { event: string }) => frame.event)).toEqual([
      "metadata",
      "values",
      "end",
    ])
    expect(frames[0].data.run.run_id).toBe(run_id)
    expect(frames[2].data.run.status).toBe("success")
  } finally {
    await writeFile(hold, "")
    if (!live.bodyUsed) await live.body?.cancel()
  }
  for (const accept of [
    "*/*",
    "application/json;q=0, */*",
    "application/json;q=0.2, text/event-stream",
  ]) {
    const res = await observe(accept)
    expect(res.headers.get("content-type")).toMatch(/^text\/event-stream/)
    expect(await res.text()).toContain("event: end")
  }
  for (const accept of [
    "text/*;q=0, */*",
    "*/*, application/json",
    "APPLICATION/JSON; charset=UTF-8",
    "application/json, text/event-stream",
  ]) {
    const res = await observe(accept)
    expect(res.headers.get("content-type")).toMatch(/^application\/json/)
    expect(await res.json()).toMatchObject([{ event: "metadata" }, { event: "end" }])
  }
  const refused = await observe("application/json;q=0, text/event-stream;q=0")
  expect(refused.status).toBe(406)
  await refused.body?.cancel()
  await send("POST", "/runs/stream", {
    body: { ...body, input: { ok: true } },
    accept: "application/json",
  })
}, 30000)

it("closes a JSON observer on errors before or after metadata", () => {
  const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
  const error = { code: "capacity_exceeded" }
  const frame = frameEncoder(undefined, true)
  expect(() => frame("metadata", undefined)).toThrow()
  expect(JSON.parse(decode(frame("error", error)))).toEqual([{ event: "error", data: error }])
  const live = frameEncoder(undefined, true)
  const id = 'escaped"id'
  const bytes = `${decode(live("metadata", {}, id))} ${decode(live("error", error))}`
  expect(JSON.parse(bytes)).toEqual([
    { event: "metadata", data: {}, id },
    { event: "error", data: error },
  ])
})
