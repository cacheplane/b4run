import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import {
  THREAD_ACCESS_METADATA_KEY,
  type ThreadAccessPolicy,
  type ThreadAccessRequest,
  type ThreadAccessResult,
} from "@b4run/sdk"
import { afterEach, describe, expect, it } from "vitest"
import { createRuntimeFetchHandler } from "../src/lib/dev/runtime-fetch-handler.js"
import { headerAuth } from "./helpers/header-auth.ts"

const cleanup: Array<() => Promise<void> | void> = []

afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn()
})

const TRIVIAL_ROUTE = "export const graph = async () => ({ ok: true })\n"

/**
 * A handler over a scratch app. `threadAccess` is injected through
 * `StartRuntimeServerOptions` rather than written to disk: `packages/cli`
 * cannot import `@b4run/testing` (not a dependency, and the reverse edge
 * would be a build cycle), so the injector's own option is exercised from
 * `packages/testing/test/thread-access-harness.test.ts` instead.
 */
async function setup(
  options: { readonly threadAccess?: ThreadAccessPolicy } = {},
): Promise<{ readonly handler: Awaited<ReturnType<typeof createRuntimeFetchHandler>> }> {
  const appRoot = await mkdtemp(join(tmpdir(), "b4-thread-access-endpoints-"))
  cleanup.push(() => rm(appRoot, { force: true, recursive: true }))
  const files: Record<string, string> = {
    "b4.config.ts": "export default {}\n",
    "package.json": '{ "name": "thread-access-endpoints-fixture", "type": "module" }\n',
    "src/app/hello/index.ts": TRIVIAL_ROUTE,
  }
  for (const [relativePath, source] of Object.entries(files)) {
    const filePath = join(appRoot, relativePath)
    await mkdir(dirname(filePath), { recursive: true })
    await writeFile(filePath, source, "utf8")
  }
  const handler = await createRuntimeFetchHandler({
    auth: headerAuth("x-user-id"),
    appRoot,
    drainDeadlineMs: 250,
    ...(options.threadAccess ? { threadAccess: options.threadAccess } : {}),
  })
  cleanup.push(() => handler.close())
  return { handler }
}

function post(path: string, payload?: unknown, headers: Record<string, string> = {}): Request {
  return new Request(new URL(path, "http://localhost"), {
    headers: { "content-type": "application/json", ...headers },
    method: "POST",
    ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
  })
}

function get(path: string, headers: Record<string, string> = {}): Request {
  return new Request(new URL(path, "http://localhost"), { headers, method: "GET" })
}

function del(path: string, headers: Record<string, string> = {}): Request {
  return new Request(new URL(path, "http://localhost"), { headers, method: "DELETE" })
}

function patch(path: string, metadata: unknown, headers: Record<string, string> = {}) {
  return new Request(new URL(path, "http://localhost"), {
    method: "PATCH",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ metadata }),
  })
}

/** Records every request the runtime made, in order. */
function recording(result: ThreadAccessResult = { decision: "allow" }): {
  readonly policy: ThreadAccessPolicy
  readonly seen: ThreadAccessRequest[]
} {
  const seen: ThreadAccessRequest[] = []
  return {
    policy: {
      fallback: (req) => {
        seen.push(req)
        return result
      },
    },
    seen,
  }
}

const owner = { "x-user-id": "owner" }
const intruder = { "x-user-id": "attacker" }
const allow = { decision: "allow" } as const
const deny = { decision: "deny" } as const

describe("caller metadata and protected ownership", () => {
  it.each([
    null,
    42,
    ["item"],
    { b4: { v: 1 } },
    { "b4:access": { ownerId: "attacker" } },
    { "b4.submissionId": "id" },
  ])(
    "rejects a malformed or reserved metadata object (%j) before invoking policy",
    async (metadata) => {
      const { policy, seen } = recording()
      const { handler } = await setup({ threadAccess: policy })
      const thread_id = crypto.randomUUID()
      for (const request of [
        post("/threads", { thread_id, metadata }),
        patch(`/threads/${thread_id}`, metadata),
      ]) {
        const response = await handler.fetch(request)
        expect(response.status).toBe(422)
        expect(await response.json()).toMatchObject({ code: "invalid_argument" })
      }
      expect(seen).toEqual([])
      expect((await handler.fetch(get(`/threads/${thread_id}`))).status).toBe(404)
    },
  )

  it("validates protected keys even with no policy installed", async () => {
    const { handler } = await setup()
    const thread_id = crypto.randomUUID()
    const metadata = { tenant: "acme", label: "example" }
    const forged = await handler.fetch(
      post("/threads", {
        thread_id,
        metadata: { ...metadata, "b4:access": { ownerId: "attacker" } },
      }),
    )
    expect(forged.status).toBe(422)
    const created = await handler.fetch(post("/threads", { thread_id, metadata }))
    expect(await created.json()).toMatchObject({ thread_id, metadata })
    const updated = await handler.fetch(patch(`/threads/${thread_id}`, { label: "updated" }))
    expect(updated.status).toBe(200)
    const fetched = await handler.fetch(get(`/threads/${thread_id}`))
    expect(await fetched.json()).toMatchObject({
      thread_id,
      metadata: { tenant: "acme", label: "updated" },
    })
  })

  it("never treats a __proto__ entry in the body or the stored record as authority", async () => {
    const { policy, seen } = recording()
    const { handler } = await setup({ threadAccess: policy })
    const metadata = JSON.parse('{"__proto__":{"b4:access":{"ownerId":"attacker"}},"keep":1}')
    const created = await handler.fetch(post("/threads", { metadata }))
    expect(created.status).toBe(200)
    const { thread_id } = (await created.json()) as { thread_id: string }
    expect((await handler.fetch(get(`/threads/${thread_id}`))).status).toBe(200)
    const subject = seen.at(-1)?.thread
    for (const values of [seen[0]?.requestedMetadata, subject?.metadata]) {
      expect(Object.getPrototypeOf(values)).toBe(Object.prototype)
      expect(values?.[THREAD_ACCESS_METADATA_KEY]).toBeUndefined()
      expect(values?.keep).toBe(1)
    }
    expect(subject?.access).toBeUndefined()
  })

  it("delivers the request, resolved principal and subject at the create, read and update gates", async () => {
    const { policy, seen } = recording()
    const { handler } = await setup({ threadAccess: policy })
    const thread_id = crypto.randomUUID()
    const path = `/threads/${thread_id}`
    const metadata = { tenant: "acme" }
    const response = await handler.fetch(post("/threads", { thread_id, metadata }, owner))
    expect(response.status).toBe(200)
    expect(seen.map(({ action, operation }) => ({ action, operation }))).toEqual([
      { action: "create", operation: "thread.create" },
      { action: "update", operation: "thread.create" },
    ])
    expect(seen[0]).toMatchObject({
      threadId: thread_id,
      principal: { id: "owner" },
      method: "POST",
      url: "/threads",
      requestedMetadata: metadata,
    })
    expect(seen[0]?.thread).toBeUndefined()
    expect(seen[1]?.thread?.metadata).toEqual(metadata)
    seen.length = 0
    await handler.fetch(get(path, owner))
    expect(seen).toHaveLength(2)
    for (const entry of seen) {
      expect(entry).toMatchObject({
        action: "read",
        operation: "thread.get",
        method: "GET",
        url: path,
        threadId: thread_id,
        principal: { id: "owner" },
        thread: { metadata },
      })
      expect(entry.requestedMetadata).toBeUndefined()
    }
    seen.length = 0
    await handler.fetch(patch(path, { tenant: "new" }, owner))
    expect(seen).toHaveLength(2)
    for (const entry of seen)
      expect(entry).toMatchObject({
        action: "update",
        operation: "thread.patch",
        method: "PATCH",
        requestedMetadata: { tenant: "new" },
        thread: { metadata },
      })
  })

  it("stores a private stamp on create and ignores later stamps", async () => {
    const seen: ThreadAccessRequest[] = []
    const { handler } = await setup({
      threadAccess: {
        fallback: (request) => {
          seen.push(request)
          return {
            decision: "allow",
            stamp: { ownerId: request.action === "create" ? "owner" : "other" },
          }
        },
      },
    })
    const thread_id = crypto.randomUUID()
    const path = `/threads/${thread_id}`
    for (const request of [
      post("/threads", { thread_id }),
      patch(path, { tenant: "new" }),
      get(path),
      post("/threads/search", {}),
    ]) {
      const result = await handler.fetch(request)
      expect(result.status).toBe(200)
      const body = await result.text()
      expect(body).not.toContain(THREAD_ACCESS_METADATA_KEY)
      expect(body).not.toContain("ownerId")
    }
    for (const entry of seen.slice(1)) {
      expect(entry.thread?.access).toEqual({ ownerId: "owner" })
      expect(entry.thread?.metadata[THREAD_ACCESS_METADATA_KEY]).toBeUndefined()
    }
  })
})

describe("concealed Thread denials", () => {
  it("gives identical responses on existing and absent ids, including a policy with a custom denial", async () => {
    const seen: ThreadAccessRequest[] = []
    const { handler } = await setup({
      threadAccess: {
        fallback: (request) => {
          seen.push(request)
          return request.principal?.id === "owner"
            ? allow
            : { decision: "deny", status: 403, body: { secret: "private" } }
        },
      },
    })
    const id = crypto.randomUUID()
    const missing = crypto.randomUUID()
    const existing = `/threads/${id}`
    const absent = `/threads/${missing}`
    expect(
      (await handler.fetch(post("/threads", { thread_id: id, metadata: { label: "old" } }, owner)))
        .status,
    ).toBe(200)
    const genuine = await handler.fetch(get(absent, owner))
    expect(genuine.status).toBe(404)
    const bytes = await genuine.text()
    expect(JSON.parse(bytes)).toEqual({ code: "not_found", message: "Resource not found" })
    for (const makeRequest of [
      (path: string) => get(path, intruder),
      (path: string) => get(`${path}/history`, intruder),
      (path: string) => patch(path, { label: "forged" }, intruder),
      (path: string) => post(`${path}/copy`, undefined, intruder),
      (path: string) => del(path, intruder),
    ]) {
      for (const path of [existing, absent]) {
        seen.length = 0
        const result = await handler.fetch(makeRequest(path))
        expect(result.status).toBe(404)
        expect(await result.text()).toBe(bytes)
        expect(seen[0]?.threadId).toBe(path === existing ? id : missing)
        expect(seen[0]?.thread?.thread_id).toBe(path === existing ? id : undefined)
      }
    }
    expect(await (await handler.fetch(post("/threads/search", {}, intruder))).json()).toEqual([])
    expect(await (await handler.fetch(get(existing, owner))).json()).toMatchObject({
      metadata: { label: "old" },
    })
    expect((await handler.fetch(del(existing, owner))).status).toBe(204)
    expect((await handler.fetch(get(existing, owner))).status).toBe(404)
  })

  it.each([{}, Object.create(allow), undefined])(
    "fails closed for malformed or inherited policy decisions (%j)",
    async (result) => {
      let installed = false
      const { handler } = await setup({
        threadAccess: { fallback: () => (installed ? result : allow) },
      })
      const id = crypto.randomUUID()
      const path = `/threads/${id}`
      expect((await handler.fetch(post("/threads", { thread_id: id }))).status).toBe(200)
      installed = true
      for (const request of [
        get(path),
        get(path + "/history"),
        patch(path, { label: "bad" }),
        del(path),
        post("/threads", {}),
      ]) {
        const result = await handler.fetch(request)
        expect(result.status).toBe(404)
        expect(await result.json()).toEqual({ code: "not_found", message: "Resource not found" })
      }
      installed = false
      expect((await handler.fetch(get(path))).status).toBe(200)
    },
  )

  it("awaits an asynchronous denial before returning a read", async () => {
    let entered = () => {}
    let release = () => {}
    const pending = new Promise<void>((resolve) => {
      entered = resolve
    })
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const { handler } = await setup({
      threadAccess: {
        fallback: () => allow,
        read: async () => {
          entered()
          await held
          return deny
        },
      },
    })
    const id = crypto.randomUUID()
    expect((await handler.fetch(post("/threads", { thread_id: id }))).status).toBe(200)
    let resolved = false
    const reading = handler.fetch(get(`/threads/${id}`)).then((result) => {
      resolved = true
      return result
    })
    await pending
    expect(resolved).toBe(false)
    release()
    expect((await reading).status).toBe(404)
  })

  it("sanitizes exceptions and never commits a create or delete through a throwing policy", async () => {
    let fail = true
    const { handler } = await setup({
      threadAccess: {
        fallback: () => {
          if (fail) throw new Error("private failure")
          return allow
        },
      },
    })
    const thread_id = crypto.randomUUID()
    const path = `/threads/${thread_id}`
    for (const request of [post("/threads", { thread_id }), del(path)]) {
      fail = true
      const response = await handler.fetch(request)
      expect(response.status).toBe(500)
      expect(await response.text()).not.toContain("private failure")
      fail = false
      if (request.method === "POST") {
        expect((await handler.fetch(get(path))).status).toBe(404)
        expect((await handler.fetch(post("/threads", { thread_id }))).status).toBe(200)
      } else expect((await handler.fetch(get(path))).status).toBe(200)
    }
  })
})

describe("creation and collisions", () => {
  it.each(["create", "update"] as const)(
    "leaves the id unclaimed on a denied %s check",
    async (action) => {
      let denied = true
      const { handler } = await setup({
        threadAccess: {
          fallback: (request) => (denied && request.action === action ? deny : allow),
        },
      })
      const thread_id = crypto.randomUUID()
      const path = `/threads/${thread_id}`
      expect((await handler.fetch(post("/threads", { thread_id }))).status).toBe(404)
      denied = false
      expect((await handler.fetch(get(path))).status).toBe(404)
      expect((await handler.fetch(post("/threads", { thread_id }))).status).toBe(200)
    },
  )

  it("re-authorizes an existing row before a duplicate error or a do_nothing response", async () => {
    const { handler } = await setup({
      threadAccess: {
        create: () => ({ ...allow, stamp: { ownerId: "owner" } }),
        fallback: (request) =>
          request.principal?.id === request.thread?.access?.ownerId ? allow : deny,
      },
    })
    const thread_id = crypto.randomUUID()
    const original = { thread_id, metadata: { label: "private" } }
    expect((await handler.fetch(post("/threads", original, owner))).status).toBe(200)
    for (const if_exists of ["raise", "do_nothing"]) {
      const request = { thread_id, if_exists, metadata: { label: "overwritten" } }
      const forbidden = await handler.fetch(post("/threads", request, intruder))
      expect(forbidden.status).toBe(404)
      expect(await forbidden.text()).not.toContain("private")
      const result = await handler.fetch(post("/threads", request, owner))
      expect(result.status).toBe(if_exists === "raise" ? 409 : 200)
      if (if_exists === "do_nothing") expect(await result.json()).toMatchObject(original)
    }
  })

  it("rechecks a concurrent winner under lock, even after an attacker passed create", async () => {
    let entered = () => {}
    let release = () => {}
    const pending = new Promise<void>((resolve) => {
      entered = resolve
    })
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const { handler } = await setup({
      threadAccess: {
        create: async (request) => {
          const ownerId = request.principal?.id
          if (ownerId === "attacker") {
            entered()
            await held
          }
          return { ...allow, stamp: { ownerId } }
        },
        fallback: (request) =>
          request.principal?.id === request.thread?.access?.ownerId ? allow : deny,
      },
    })
    const thread_id = crypto.randomUUID()
    const request = { thread_id, if_exists: "do_nothing" }
    const attacker = handler.fetch(post("/threads", request, intruder))
    await pending
    try {
      expect(
        (
          await handler.fetch(
            post("/threads", { ...request, metadata: { label: "private" } }, owner),
          )
        ).status,
      ).toBe(200)
    } finally {
      release()
    }
    const loser = await attacker
    expect(loser.status).toBe(404)
    expect(await loser.text()).not.toContain("private")
    expect((await handler.fetch(get(`/threads/${thread_id}`, owner))).status).toBe(200)
  })
})
