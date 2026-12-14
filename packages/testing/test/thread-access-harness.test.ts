import { fileURLToPath } from "node:url"
import { defineAuth, defineThreadAccess, deny, permit, type ThreadAccessRequest } from "@b4run/sdk"
import { describe, expect, it } from "vitest"

import { createAgentProtocolInjector } from "../src/http-inject.js"
import { createThreadAccessHarness } from "../src/thread-access-harness.js"

const appRoot = fileURLToPath(new URL("./fixtures/probe-app", import.meta.url))

describe("createThreadAccessHarness", () => {
  it("routes an action to its own handler when the policy has one", async () => {
    const seen: string[] = []
    const harness = createThreadAccessHarness({
      policy: defineThreadAccess({
        delete: () => {
          seen.push("delete")
          return deny()
        },
        fallback: () => {
          seen.push("fallback")
          return permit()
        },
      }),
    })
    expect(await harness.check({ action: "delete", threadId: "t-1" })).toEqual({
      decision: "deny",
    })
    expect(await harness.check({ action: "read", threadId: "t-1" })).toEqual({ decision: "allow" })
    expect(seen).toEqual(["delete", "fallback"])
  })

  it("fills in sane defaults for method, url and operation, and an anonymous principal", async () => {
    let received: ThreadAccessRequest | undefined
    const harness = createThreadAccessHarness({
      policy: defineThreadAccess({
        fallback: (req) => {
          received = req
          return permit()
        },
      }),
    })
    await harness.check({ action: "read", threadId: "t-9" })
    expect(received).toMatchObject({
      action: "read",
      method: "GET",
      operation: "thread.get",
      threadId: "t-9",
      url: "/threads/t-9",
    })
    expect(received?.principal).toBeUndefined()
    expect(received?.thread).toBeUndefined()
    expect(received?.requestedMetadata).toBeUndefined()
  })

  it("passes an explicit operation, principal, thread and requestedMetadata through", async () => {
    let received: ThreadAccessRequest | undefined
    const harness = createThreadAccessHarness({
      policy: defineThreadAccess({
        fallback: (req) => {
          received = req
          return permit()
        },
      }),
    })
    await harness.check({
      action: "read",
      operation: "thread.history",
      principal: { id: "u-1" },
      requestedMetadata: { tenant: "acme" },
      thread: {
        access: { ownerId: "u-1" },
        created_at: "2026-01-01T00:00:00.000Z",
        metadata: { tenant: "acme" },
        status: "idle",
        thread_id: "t-9",
        updated_at: "2026-01-01T00:00:00.000Z",
      },
      threadId: "t-9",
    })
    expect(received?.operation).toBe("thread.history")
    expect(received?.principal).toEqual({ id: "u-1" })
    expect(received?.thread?.access).toEqual({ ownerId: "u-1" })
    expect(received?.requestedMetadata).toEqual({ tenant: "acme" })
  })

  it("reports requestedWorkspace as present but undefined by default, and passes one through", async () => {
    const received: ThreadAccessRequest[] = []
    const harness = createThreadAccessHarness({
      policy: defineThreadAccess({
        fallback: (req) => {
          received.push(req)
          return permit()
        },
      }),
    })
    const digest = "a".repeat(64)
    await harness.check({ action: "create" })
    await harness.check({
      action: "create",
      operation: "workspace.source.put",
      requestedWorkspace: { sourceDigest: digest },
    })
    expect(Object.hasOwn(received[0] ?? {}, "requestedWorkspace")).toBe(true)
    expect(received[0]?.requestedWorkspace).toBeUndefined()
    expect(received[1]?.operation).toBe("workspace.source.put")
    expect(received[1]?.requestedWorkspace).toEqual({ sourceDigest: digest })
  })

  it("defaults resuming to false and passes an explicit one through", async () => {
    const received: ThreadAccessRequest[] = []
    const harness = createThreadAccessHarness({
      policy: defineThreadAccess({
        fallback: (req) => {
          received.push(req)
          return permit()
        },
      }),
    })
    await harness.check({ action: "read", threadId: "t-1" })
    await harness.check({
      action: "update",
      operation: "input.respond",
      resuming: true,
      threadId: "t-1",
    })
    expect(received.map((req) => req.resuming)).toEqual([false, true])
  })

  it("reports POST for standard search and Run controls under their read, update and delete policies", async () => {
    const seen: ThreadAccessRequest[] = []
    const harness = createThreadAccessHarness({
      policy: defineThreadAccess({
        fallback: (req) => {
          seen.push(req)
          return permit()
        },
      }),
    })
    await harness.check({ action: "read", operation: "run.search" })
    await harness.check({ action: "update", operation: "run.cancel" })
    await harness.check({ action: "delete", operation: "run.rollback" })
    await harness.check({ action: "delete", operation: "run.delete" })
    expect(seen.map((req) => req.method)).toEqual(["POST", "POST", "POST", "DELETE"])
  })

  it("runs the result through the runtime's own normalization, so a malformed return denies", async () => {
    const harness = createThreadAccessHarness({
      policy: { fallback: () => undefined as never },
    })
    expect(await harness.check({ action: "read", threadId: "t-1" })).toEqual({ decision: "deny" })
  })

  it("drops a deny status the runtime would drop", async () => {
    const harness = createThreadAccessHarness({
      policy: { fallback: () => ({ decision: "deny", status: 401 }) as never },
    })
    expect(await harness.check({ action: "delete", threadId: "t-1" })).toEqual({
      decision: "deny",
    })
  })

  it("awaits an async handler", async () => {
    const harness = createThreadAccessHarness({
      policy: defineThreadAccess({ fallback: async () => permit({ ownerId: "u-1" }) }),
    })
    expect(await harness.check({ action: "create" })).toEqual({
      decision: "allow",
      stamp: { ownerId: "u-1" },
    })
  })
})

describe("createAgentProtocolInjector({ threadAccess, auth })", () => {
  it("gates the injected app's thread endpoints on the injected auth's principal", async () => {
    const ap = await createAgentProtocolInjector({
      appRoot,
      auth: defineAuth({
        authenticate: ({ headers }) =>
          headers["x-api-key"] === "secret" ? { id: "service" } : undefined,
      }),
      threadAccess: defineThreadAccess({
        fallback: (req) => (req.principal?.id === "service" ? permit() : deny()),
      }),
    })
    try {
      const denied = await ap.inject({ method: "POST", payload: {}, url: "/threads" })
      expect(denied.statusCode).toBe(404)

      const allowed = await ap.inject({
        headers: { "x-api-key": "secret" },
        method: "POST",
        payload: {},
        url: "/threads",
      })
      expect(allowed.statusCode).toBe(200)
    } finally {
      await ap.close()
    }
  }, 60_000)

  it("leaves an injector with no policy open, exactly as before", async () => {
    const ap = await createAgentProtocolInjector({ appRoot })
    try {
      const created = await ap.inject({ method: "POST", payload: {}, url: "/threads" })
      expect(created.statusCode).toBe(200)
    } finally {
      await ap.close()
    }
  }, 60_000)
})
