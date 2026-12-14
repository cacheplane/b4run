import { readFileSync } from "node:fs"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { B4Config } from "@b4run/core"
import { sqliteMemoryStore } from "@b4run/memory"
import { defineAuth } from "@b4run/sdk"
import type {
  B4Agent,
  B4ErrorResponse,
  Item,
  StoreApprovalResponse,
} from "@b4run/sdk/agent-protocol"
import { createSqliteStore } from "@b4run/sqlite-storage"
import { Ajv2020 } from "ajv/dist/2020.js"
import { fullFormats } from "ajv-formats/dist/formats.js"
import { afterEach, expect, it, vi } from "vitest"
import { startRuntimeServer } from "../src/lib/dev/runtime-server.ts"

const contract = new Ajv2020({ strict: false, formats: fullFormats })
contract.addSchema({
  ...JSON.parse(
    readFileSync(new URL("../../sdk/dist/agent-protocol.schema.json", import.meta.url), "utf8"),
  ),
  $id: "urn:b4:store:http",
})
function conforms(name: string, value: unknown) {
  const validate = contract.compile({ $ref: "urn:b4:store:http#/$defs/" + name })
  expect(validate(value), JSON.stringify(validate.errors)).toBe(true)
}
const cleanup: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
})
const origin = "https://client.example"
const itemPath = "/store/items"
const scope = "route=/echo|user=a%7Cb"
const namespace = ["b4", "memory", scope]
const address = { namespace, key: "a/b+%" }
const query =
  itemPath +
  "?" +
  new URLSearchParams([...namespace.map((n) => ["namespace", n]), ["key", address.key]])
const createdAt = "2026-11-01T00:00:00.000Z"
const candidate = {
  id: address.key,
  namespace: scope,
  kind: "semantic" as const,
  status: "candidate" as const,
  createdAt,
  updatedAt: createdAt,
  content: "blue",
  data: { subject: "team", predicate: "color", value: "blue" },
  tags: ["test"],
  confidence: 0.6,
  source: { type: "tool" as const, id: "remember" },
}
async function boot(
  config: B4Config = {},
  auth?: ReturnType<typeof defineAuth>,
  memoryScope?: readonly string[],
) {
  const appRoot = await mkdtemp(join(tmpdir(), "store-wire-"))
  cleanup.push(() => rm(appRoot, { force: true, recursive: true, maxRetries: 5 }))
  await mkdir(join(appRoot, "src/app/echo"), { recursive: true })
  await writeFile(join(appRoot, "src/app/echo/index.ts"), "export const workflow=async x=>x")
  if (memoryScope)
    await writeFile(
      join(appRoot, "src/app/echo/memory.ts"),
      'export default {kind:"semantic",scope:' + JSON.stringify(memoryScope) + ",schema:{}}",
    )
  await writeFile(join(appRoot, "b4.config.ts"), "export default {}")
  await writeFile(join(appRoot, "package.json"), '{"type":"module"}')
  const memory = sqliteMemoryStore({ path: ":memory:" })
  const server = await startRuntimeServer({
    appRoot,
    host: "127.0.0.1",
    port: 0,
    config,
    memoryStore: async () => memory,
    ...(auth ? { auth } : {}),
  })
  cleanup.push(server.close)
  const send = (
    path: string,
    method = "GET",
    body?: unknown,
    headers: Record<string, string> = {},
  ) =>
    fetch(server.url + path, {
      method,
      headers: { origin, "content-type": "application/json", ...headers },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
  return { send, memory }
}

it("round trips literal addresses, root and ETags through real HTTP and CORS", async () => {
  const { send } = await boot({ server: { cors: { origins: [origin] } } })
  const pre = await send(itemPath, "OPTIONS", undefined, {
    "access-control-request-method": "PUT",
    "access-control-request-headers": "If-Match, Idempotency-Key",
  })
  expect(pre.headers.get("access-control-allow-methods")).toContain("PUT")
  expect(pre.headers.get("access-control-allow-headers")).toMatch(/if-match.*idempotency-key/i)
  const path = itemPath + "?namespace=a%2Fb&namespace=&namespace=%252F&key="
  const item = {
    namespace: ["a/b", "", "%2F"],
    key: "",
    value: { "dotted.key": [null, { a: 2, b: 1 }] },
  }
  for (const ns of [[], item.namespace]) {
    const put = await send(itemPath, "PUT", { ...item, namespace: ns })
    expect(put.status).toBe(204)
    expect(await put.text()).toBe("")
  }
  const get = await send(path)
  expect(get.status).toBe(200)
  expect(get.headers.get("access-control-expose-headers")).toMatch(/etag/i)
  const etag = get.headers.get("etag")!
  expect(etag).toMatch(/^".+"$/)
  const found = await get.json()
  conforms("Item", found)
  expect(found).toMatchObject(item)
  expect(((await (await send(itemPath + "?key=")).json()) as Item).namespace).toEqual([])
  expect((await send(itemPath, "PUT", item, { "if-match": '"wrong"' })).status).toBe(412)
  expect(
    (
      await send(
        itemPath,
        "PUT",
        { ...item, value: { "dotted.key": [null, { b: 1, a: 2 }] } },
        { "if-match": etag },
      )
    ).status,
  ).toBe(204)
  expect((await send(path)).headers.get("etag")).toBe(etag)
  const del = await send(itemPath, "DELETE", { key: "" })
  expect(del.status).toBe(204)
  expect(await del.text()).toBe("")
  expect((await send(itemPath + "?key=")).status).toBe(404)
  expect((await send(path)).status).toBe(200)
  expect(
    (await send(itemPath, "DELETE", { key: "", namespace: item.namespace }, { "if-match": etag }))
      .status,
  ).toBe(204)
})

it("validates Store requests and retires legacy routes", async () => {
  const { send } = await boot()
  for (const [path, method, body] of [
    [itemPath, "PUT", { key: "x", value: {} }],
    [itemPath, "PUT", { namespace: [], key: "x", value: [] }],
    [itemPath, "DELETE", { namespace: "x", key: "x" }],
    [itemPath + "/search", "POST", { limit: -1 }],
    [itemPath + "/search", "POST", { filter: { $and: [] } }],
    [itemPath + "/search", "POST", { offset: 0.5 }],
    ["/store/namespaces", "POST", { max_depth: -1 }],
    [itemPath + "/approve", "POST", address],
    [itemPath + "/approve", "POST", { key: "x", if_revision: "x" }],
  ] as const) {
    const response = await send(path, method, body)
    expect(response.status, JSON.stringify(body)).toBe(422)
    conforms("B4ErrorResponse", await response.json())
  }
  for (const path of [itemPath, itemPath + "?key=a&key=b"])
    expect((await send(path)).status).toBe(400)
  for (const suffix of ["", "/x/approve", "/x/reject"])
    expect((await send("/memory/candidates" + suffix, suffix ? "POST" : "GET")).status).toBe(404)
})

it("binds receipt recovery after dedup to current authorization and the inspected version", async () => {
  const authenticate = vi.fn(({ headers }: { headers: Record<string, string> }) => ({
    id: headers["x-caller"] ?? "a|b",
  }))
  const { send, memory } = await boot(
    {
      memory: { resolveScope: ({ principal }) => (principal ? { user: principal.id } : {}) },
      server: { agentProtocol: { store: { receiptRetentionMs: 60000 } } },
    },
    defineAuth({ authenticate }),
  )
  await memory.put({ ...candidate, id: "survivor", status: "active" })
  await memory.put(candidate, { embedding: new Float32Array([1, 0]), embeddingModel: "hidden" })
  expect((await send(itemPath, "PUT", { ...address, value: candidate })).status).toBe(403)
  const get = await send(query)
  expect(await get.json()).toEqual({
    ...address,
    value: candidate,
    created_at: createdAt,
    updated_at: createdAt,
  })
  const approve = (tag: string, caller = "a|b") =>
    send(
      itemPath + "/approve",
      "POST",
      { ...address, if_revision: tag },
      { "Idempotency-Key": "intent", "x-caller": caller },
    )
  const tag = get.headers.get("etag")!
  await memory.put(candidate)
  const stale = await approve(tag)
  expect(stale.status).toBe(409)
  expect(((await stale.json()) as B4ErrorResponse).code).toBe("item_changed")
  const current = (await send(query)).headers.get("etag")!
  const result = (await (await approve(current)).json()) as StoreApprovalResponse
  conforms("StoreApprovalResponse", result)
  expect(result).toMatchObject({
    item: { key: "survivor" },
    action: "deduped",
    removed: [address],
    replayed: false,
  })
  expect(await (await approve(current)).json()).toEqual({ ...result, replayed: true })
  expect((await approve(current, "outsider")).status).toBe(404)
  expect(authenticate).toHaveBeenCalledTimes(7)
  const agent = (await (await send("/agents/%2Fecho%23workflow")).json()) as B4Agent
  conforms("B4Agent", agent)
  expect(agent.capabilities["run.b4.store"]).toMatchObject({
    generic: false,
    managedMemory: true,
    approval: true,
    receiptRetentionMs: 60000,
  })
})

it("checks configured readiness, redacts failures and never returns a partial page", async () => {
  const adapter = createSqliteStore({ path: ":memory:" })
  cleanup.push(() => adapter.close())
  const fail = async () => {
    throw Object.assign(new Error("driver secret"), { code: "ECONNREFUSED" })
  }
  const { send, memory } = await boot({
    server: { agentProtocol: { store: { adapter: { ...adapter, ready: fail, search: fail } } } },
  })
  await memory.put(candidate)
  const probe = await send("/readyz")
  expect(probe.status).toBe(503)
  expect(
    ((await probe.json()) as { checks: { store: { status: string } } }).checks.store.status,
  ).toBe("not_ready")
  const response = await send(itemPath + "/search", "POST", {})
  expect(response.status).toBe(503)
  expect(await response.text()).not.toContain("driver secret")
})

it("uses the declaring route for personal scopes without a route component and scopes discovery", async () => {
  const { send, memory } = await boot(
    {
      memory: {
        resolveScope: ({ routePath, principal }) => ({
          tenant: routePath === "/echo" ? "mine" : "wrong",
          user: principal?.id ?? "",
        }),
      },
    },
    defineAuth({
      authenticate: ({ headers }) =>
        headers["x-caller"] ? { id: headers["x-caller"] } : undefined,
    }),
    ["tenant", "user"],
  )
  for (const tenant of ["mine", "wrong"])
    await memory.put({ ...candidate, id: tenant, namespace: "tenant=" + tenant + "|user=a" })
  const search = await send(
    itemPath + "/search",
    "POST",
    { namespace_prefix: ["b4", "memory"] },
    { "x-caller": "a" },
  )
  expect(await search.json()).toMatchObject({ items: [{ key: "mine" }] })
  const agent = async (headers: Record<string, string>) =>
    (
      (await (
        await send("/agents/%2Fecho%23workflow", "GET", undefined, headers)
      ).json()) as B4Agent
    ).capabilities["run.b4.store"]
  expect(await agent({})).toBeUndefined()
  const browse = vi.spyOn(memory, "browse")
  expect((await send(itemPath + "/search", "POST", {})).status).toBe(403)
  expect((await send("/store/namespaces", "POST", { prefix: ["b4", "memory"] })).status).toBe(403)
  expect(browse).not.toHaveBeenCalled()
  const readiness = await send("/readyz")
  expect(await readiness.json()).not.toHaveProperty("checks.store")
  expect(await agent({ "x-caller": "a" })).toMatchObject({ approval: true })
})
