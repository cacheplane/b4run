import { readFile, writeFile } from "node:fs/promises"
import { OpenAPIClientAxios, type OperationMethodArguments } from "openapi-client-axios"
import { expect } from "vitest"

// Generate the client from the upstream document. No B4 SDK, route helpers,
// extension fields or hand-built request URLs participate in this journey.
export async function exerciseActiveClient(baseURL: string, hold: string) {
  const definition = JSON.parse(
    await readFile(
      new URL("../../../../test/agent-protocol/fixtures/upstream/openapi.json", import.meta.url),
      "utf8",
    ),
  )
  delete definition.paths["/threads/{thread_id}/stream"]
  delete definition.paths["/threads/{thread_id}/commands"]
  const api = new OpenAPIClientAxios({
    definition,
    axiosConfigDefaults: {
      baseURL,
      proxy: false,
      timeout: 10000,
      maxRedirects: 0,
      // OpenAPI form/explode arrays use repeated keys, without Axios's [] suffix.
      paramsSerializer: { indexes: null },
    },
  })
  const client = api.initSync()
  const visited = new Set<string>()
  async function call(name: string, ...args: OperationMethodArguments) {
    const method = client[name]
    if (!method) throw new Error(`No client method for ${name}`)
    const result = await method(...args)
    visited.add(name)
    return result.data
  }

  const agent = { agent_id: "/echo#workflow" }
  expect(await call("search_agents", {}, {})).toContainEqual(expect.objectContaining(agent))
  expect(await call("get_agent", agent)).toMatchObject(agent)
  expect(await call("get_agent_schemas", agent)).toMatchObject(agent)

  const { thread_id } = await call("create_thread", {}, {})
  expect(thread_id).toEqual(expect.any(String))
  const thread = { thread_id }
  await call("patch_thread", thread, { metadata: { color: "blue" } })
  expect(await call("get_thread", thread)).toMatchObject({ thread_id, metadata: { color: "blue" } })
  expect(await call("search_threads", {}, {})).toContainEqual(expect.objectContaining(thread))
  const start = { ...thread, ...agent, input: { ok: true } }
  const { run_id } = await call("create_run", {}, start)
  expect(run_id).toEqual(expect.any(String))
  const run = { run_id }
  expect(await call("wait_run", run)).toMatchObject({ run: { ...run, status: "success" } })
  expect(await call("get_run", run)).toMatchObject({ ...thread, ...run, status: "success" })
  expect(await call("search_runs", {}, thread)).toContainEqual(expect.objectContaining(run))
  const frames = await call("stream_run", run, undefined, {
    headers: { Accept: "application/json" },
  })
  expect(frames).toMatchObject([{ event: "metadata" }, { event: "end" }])
  // History contains checkpoints. The echo workflow returns values without saving a checkpoint.
  expect(await call("get_thread_history", thread)).toEqual([])
  const copy = await call("copy_thread", thread)
  expect(copy.thread_id).not.toBe(thread_id)
  await call("delete_thread", { thread_id: copy.thread_id })
  await expect(call("get_thread", { thread_id: copy.thread_id })).rejects.toMatchObject({
    response: { status: 404 },
  })
  await call("delete_run", run)

  try {
    const active = await call("create_run", {}, { ...start, input: { hold } })
    await call("cancel_run", { run_id: active.run_id, wait: "true", action: "interrupt" })
    expect(await call("wait_run", { run_id: active.run_id })).toMatchObject({
      run: { status: "interrupted" },
    })
  } finally {
    await writeFile(hold, "")
  }
  expect(await call("create_and_wait_run", {}, start)).toMatchObject({
    run: { thread_id, status: "success" },
  })
  const stream = await call(
    "create_and_stream_run",
    {},
    { ...start, stream_mode: ["values"] },
    { headers: { Accept: "text/event-stream" }, responseType: "text" },
  )
  expect([...stream.matchAll(/^event: (.+)$/gm)].map((m) => m[1])).toEqual([
    "metadata",
    "values",
    "end",
  ])

  const address = { namespace: ["independent", "client"], key: "a + b" }
  const item = { ...address, value: { ok: true } }
  await call("put_item", {}, item)
  expect(await call("get_item", address)).toMatchObject(item)
  expect(await call("search_items", {}, { namespace_prefix: address.namespace })).toMatchObject({
    items: [item],
  })
  expect(await call("list_namespaces", {}, {})).toContainEqual(address.namespace)
  await call("delete_item", {}, address)
  await expect(call("get_item", address)).rejects.toMatchObject({ response: { status: 404 } })
  expect(visited.size).toBe(24)
  expect(visited).toEqual(new Set(api.getOperations().map((op) => op.operationId)))
}
