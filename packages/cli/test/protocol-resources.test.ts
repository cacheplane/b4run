import { THREAD_ACCESS_METADATA_KEY } from "@b4run/sdk"
import type { B4Agent, B4Thread } from "@b4run/sdk/agent-protocol"
import { afterEach, describe, expect, it } from "vitest"
import { setRequestPrincipal } from "../src/lib/dev/auth.ts"
import { createAgentCatalog } from "../src/lib/dev/protocol/catalog.ts"
import { protocolErrorResponse } from "../src/lib/dev/protocol/errors.ts"
import { handleAgentRoutes } from "../src/lib/dev/protocol/routes-agents.ts"
import {
  createProtocolThreadService,
  handleThreadRoutes,
} from "../src/lib/dev/protocol/routes-threads.ts"
import { createRuntimeRegistryFromManifest } from "../src/lib/dev/runtime-registry-core.ts"
import { body, fixture, threadId } from "./fixtures/protocol-admission.ts"

const cleanup: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close()
})

async function resources() {
  const f = await fixture()
  cleanup.push(() => f.close())
  const service = createProtocolThreadService(f.authority)
  const registry = createRuntimeRegistryFromManifest({
    appRoot: f.directory,
    routes: (["workflow", "chain", "agent", "graph"] as const).map((kind) => ({
      id: `/${kind}`,
      pathname: `/${kind}`,
      kind,
      routeDir: f.directory,
      entryFile: `${f.directory}/${kind}.ts`,
      segments: [],
    })),
  })
  let hidden: string | undefined
  async function send(method: string, path: string, payload?: unknown) {
    const url = new URL(path, "http://local")
    const request = new Request(url, {
      method,
      ...(payload === undefined
        ? {}
        : {
            body: JSON.stringify(payload),
            headers: { "Content-Type": "application/json" },
          }),
    })
    setRequestPrincipal(request, { id: "alice" })
    try {
      const response =
        (await handleAgentRoutes(request, url, () =>
          createAgentCatalog({
            request,
            registry,
            appRoot: f.directory,
            limits: { requestBytes: 1048576, pendingPrompts: 64 },
            middleware: async (req) =>
              req.routeId === hidden
                ? { action: "reject", status: 403, body: "private" }
                : { action: "continue" },
          }),
        )) ?? (await handleThreadRoutes(request, url, service))
      if (!response) throw new Error("Unmatched route")
      return response
    } catch (error) {
      return protocolErrorResponse(error)
    }
  }
  return {
    f,
    send,
    hide: (name: string) => {
      hidden = name
    },
  }
}

describe("standard Agent HTTP bindings", () => {
  it("lists all kinds in canonical order and applies authority and filters before paging", async () => {
    const { send, hide } = await resources()
    const result = await send("POST", "/agents/search", {})
    expect(result.status).toBe(200)
    const agents = (await result.json()) as B4Agent[]
    expect(agents.map((a) => a.agent_id)).toEqual([
      "/agent#agent",
      "/chain#chain",
      "/graph#graph",
      "/workflow#workflow",
    ])
    hide("/agent")
    expect(await (await send("POST", "/agents/search", { offset: 1, limit: 1 })).json()).toEqual([
      agents[2],
    ])
    expect(await (await send("POST", "/agents/search", { name: "GrA", limit: 1 })).json()).toEqual([
      agents[2],
    ])
    expect(
      await (
        await send("POST", "/agents/search", {
          metadata: { b4: { kind: "graph" } },
        })
      ).json(),
    ).toEqual([])
    expect(
      await (await send("POST", "/agents/search", { metadata: agents[2]?.metadata })).json(),
    ).toEqual([agents[2]])
    expect((await send("GET", "/agents/%2Fagent%23agent")).status).toBe(404)
  })

  it("decodes an Agent ID once and returns a standard schema", async () => {
    const { send } = await resources()
    const path = "/agents/%2Fchain%23chain"
    expect(await (await send("GET", path)).json()).toMatchObject({
      agent_id: "/chain#chain",
    })
    expect(await (await send("GET", path + "/schemas")).json()).toEqual({
      agent_id: "/chain#chain",
      input_schema: {},
      output_schema: {},
    })
    expect((await send("GET", "/agents/%252Fchain%2523chain")).status).toBe(404)
    expect((await send("GET", "/agents/%zz")).status).toBe(422)
  })
})

describe("standard Thread HTTP bindings over coordinated storage", () => {
  it("creates a UUID, conceals stamps and preserves the exact authorized winner on collision", async () => {
    const { send, f } = await resources()
    const result = await send("POST", "/threads", {
      metadata: { title: "one" },
    })
    expect(result.status).toBe(200)
    const created = (await result.json()) as B4Thread
    expect(created.thread_id).toMatch(/^[0-9a-f-]{36}$/)
    expect(created.metadata).not.toHaveProperty(THREAD_ACCESS_METADATA_KEY)
    expect(created.metadata.b4).toMatchObject({
      throughSeq: 0,
      eventId: null,
      run: null,
      turn: null,
      pending: [],
    })
    const input = { thread_id: created.thread_id, metadata: { title: "two" } }
    const duplicate = await send("POST", "/threads", input)
    expect(duplicate.status).toBe(409)
    expect(await duplicate.json()).toMatchObject({ code: "thread_exists" })
    const retry = await send("POST", "/threads", {
      ...input,
      if_exists: "do_nothing",
    })
    expect(retry.status).toBe(200)
    expect(await retry.json()).toEqual(created)
    expect(await (await send("GET", `/threads/${created.thread_id}`)).json()).toEqual(created)
    f.deny()
    for (const if_exists of ["raise", "do_nothing"]) {
      expect((await send("POST", "/threads", { ...input, if_exists })).status).toBe(404)
    }
  })

  it("checks the actual stamped row, filters protected data before paging and merges annotations by key", async () => {
    const { f, send } = await resources()
    const path = `/threads/${threadId}`
    await send("POST", "/threads", {
      thread_id: threadId,
      metadata: { nested: { a: 1 }, tag: "yes" },
    })
    const result = await send("PATCH", path, {
      metadata: { nested: { b: 2 } },
      checkpoint: { checkpoint_id: crypto.randomUUID() },
    })
    expect(result.status).toBe(200)
    const updated = (await result.json()) as B4Thread
    expect(updated.metadata.nested).toEqual({ b: 2 })
    expect(updated.metadata.tag).toBe("yes")
    const hidden = crypto.randomUUID()
    await send("POST", "/threads", {
      thread_id: hidden,
      metadata: { tag: "yes" },
    })
    f.revokeOrigin(hidden)
    expect(
      await (
        await send("POST", "/threads/search", {
          metadata: { tag: "yes" },
          limit: 1,
        })
      ).json(),
    ).toMatchObject([{ thread_id: threadId }])
    expect(
      await (
        await send("POST", "/threads/search", {
          metadata: { [THREAD_ACCESS_METADATA_KEY]: { owner: "alice" } },
        })
      ).json(),
    ).toEqual([])
    expect(f.policyRequests().some((r) => r.thread?.access?.owner === "alice")).toBe(true)
    expect(await (await send("GET", path + "/history")).json()).toEqual([])
    expect((await (await f.store(threadId)).snapshot()).runs).toHaveLength(0)
  })

  it("uses one authorized cut for current Run, messages and activity and never returns receipts", async () => {
    const { f, send } = await resources()
    const accepted = await f.admit(body({ thread_id: threadId, if_not_exists: "create" }))
    const snapshot = await (await f.store(threadId)).snapshot()
    const path = `/threads/${threadId}`
    const result = await send("GET", path)
    expect(result.status).toBe(200)
    const thread = (await result.json()) as B4Thread
    expect(thread).toMatchObject({
      status: "busy",
      messages: [{ id: "user-1", content: "hello" }],
      metadata: {
        b4: {
          throughSeq: snapshot.throughSeq,
          eventId: `b4e1.${snapshot.scope.generation}.${snapshot.throughSeq}`,
          run: { runId: accepted.runId, phase: "accepted" },
          turn: { turnId: accepted.runId, state: "running" },
          activity: [{ id: "user-1", type: "message" }],
        },
      },
    })
    expect(JSON.stringify(thread)).not.toContain("submissionId")
    expect((await send("PATCH", path, { values: { counter: 1 } })).status).toBe(409)
    expect((await send("DELETE", path)).status).toBe(409)
    f.removeOriginalAgent()
    expect((await send("GET", path)).status).toBe(404)
    expect((await send("GET", path + "/history")).status).toBe(404)
    expect(await (await send("POST", "/threads/search", {})).json()).toEqual([])
    expect((await (await f.store(threadId)).snapshot()).runs).toHaveLength(1)
  })

  it("restores an unfinished message and uncertain tool from the same journal watermark", async () => {
    const { f, send } = await resources()
    const { runId } = await f.admit(body({ thread_id: threadId, if_not_exists: "create" }))
    const store = await f.store(threadId)
    const last = await store.transaction(async (tx) => {
      for (const data of [
        { event: "message-start", id: "answer", role: "ai" },
        { event: "content-block-start", index: 0, content: { type: "text", text: "Hello " } },
        { event: "content-block-delta", index: 0, delta: { type: "text-delta", text: "雪" } },
      ] as const)
        await tx.journal.append({
          ownerRunId: runId,
          namespace: [],
          event: {
            type: "event",
            method: "messages",
            params: { namespace: [], timestamp: 1, data },
          },
        })
      return tx.journal.append({
        ownerRunId: runId,
        namespace: [],
        event: {
          type: "event",
          method: "tools",
          params: {
            namespace: [],
            timestamp: 2,
            data: {
              event: "tool-started",
              toolCallId: "read",
              toolName: "readFile",
              input: { file: "doc" },
            },
          },
        },
      })
    })
    const result = await send("GET", `/threads/${threadId}`)
    expect(result.status).toBe(200)
    const thread = (await result.json()) as B4Thread
    expect(thread.metadata.b4.throughSeq).toBe(last.seq)
    expect(thread.metadata.b4.eventId).toBe(last.eventId)
    expect(thread.messages?.at(-1)).toEqual({
      id: "answer",
      role: "assistant",
      content: [{ type: "text", text: "Hello 雪" }],
    })
    expect(thread.metadata.b4.activity.slice(-2)).toMatchObject([
      { id: "answer", type: "message", state: "open", payload: { messageId: "answer" } },
      { id: "read", type: "tool", state: "open", effectsUncertain: true, sourceSeq: last.seq },
    ])
    expect((await store.snapshot()).thread?.thread.messages).toHaveLength(1)
  })

  it("rejects forged metadata, invalid history queries and copy bodies before mutation", async () => {
    const { send, f } = await resources()
    const path = `/threads/${threadId}`
    for (const key of ["b4", THREAD_ACCESS_METADATA_KEY]) {
      expect((await send("POST", "/threads", { metadata: { [key]: {} } })).status).toBe(422)
    }
    await send("POST", "/threads", { thread_id: threadId })
    const store = await f.store(threadId)
    const before = await store.snapshot()
    expect((await send("PATCH", path, { metadata: { b4: { v: 1 } } })).status).toBe(422)
    expect((await send("GET", `${path}/history?limit=1&limit=2`)).status).toBe(400)
    for (const query of ["limit=1.2", "limit=1001", "limit=", "bogus=1"]) {
      expect((await send("GET", path + "/history?" + query)).status).toBe(422)
    }
    expect((await send("POST", path + "/copy", {})).status).toBe(400)
    for (const result of [
      await send("PATCH", path, { values: { counter: 1 } }),
      await send("DELETE", path),
    ]) {
      expect(result.status).toBe(422)
      expect(await result.json()).toMatchObject({ code: "not_supported" })
    }
    expect(await store.snapshot()).toEqual(before)
  })
})
