import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { decode } from "@ag-ui/proto"
import { B4_TURN_METADATA_KEY, readPersistedTurnEnd } from "@b4run/sdk"
import { AIMessage } from "@langchain/core/messages"
import { tool } from "@langchain/core/tools"
import { END, MemorySaver, MessagesAnnotation, START, StateGraph } from "@langchain/langgraph"
import { ToolNode } from "@langchain/langgraph/prebuilt"
import { afterEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { createRuntimeFetchHandler } from "../src/lib/dev/runtime-fetch-core.ts"
import { routeCheckpointer } from "../src/lib/runtime/checkpoint-route-provenance.ts"
import {
  chatFixtureApp,
  fakeMemoryStore,
  fakePermissionsStore,
  inMemoryFilesystem,
  memoryThreadsStore,
} from "./helpers/fetch-entry-fixture.ts"
import { buildStaticModulesForFixture, cleanup } from "./helpers/static-modules-fixture.ts"

function barrier() {
  let release!: () => void
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  cleanup.push(() => release())
  return { promise, release }
}
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn()
})
const tick = () => new Promise((resolve) => setImmediate(resolve))

async function fixture(opaque?: "success" | "failure", failFinalStatus = false) {
  const entered = barrier(),
    held = barrier(),
    writeEntered = barrier(),
    writeHeld = barrier(),
    statusEntered = barrier(),
    statusHeld = barrier()
  let opaqueFinished = false
  let toolFinished = false,
    next = 0,
    models = 0,
    ownerDisposed = 0,
    ownerReleased = 0
  class HeldSaver extends MemorySaver {
    override async put(...args: Parameters<MemorySaver["put"]>) {
      if (toolFinished) {
        writeEntered.release()
        await writeHeld.promise
      }
      return super.put(...args)
    }
  }
  const saver = new HeldSaver(),
    threadId = "owned",
    route = opaque ? "/chat#workflow" : "/chat#agent"
  const raw = tool(
    async (_input, config) => {
      entered.release()
      try {
        await held.promise
        expect(config.signal?.aborted).toBe(false)
        return "settled"
      } finally {
        toolFinished = true
      }
    },
    { name: "work", description: "held native work", schema: z.object({}) },
  )
  const graph = new StateGraph(MessagesAnnotation)
    .addNode("model", () => {
      models++
      return {
        messages: [
          new AIMessage({ content: "", tool_calls: [{ name: "work", id: "work", args: {} }] }),
        ],
      }
    })
    .addNode("tools", new ToolNode([raw]))
    .addNode("next", () => {
      next++
      return { messages: [new AIMessage("too late")] }
    })
    .addEdge(START, "model")
    .addEdge("model", "tools")
    .addEdge("tools", "next")
    .addEdge("next", END)
    .compile({ checkpointer: routeCheckpointer(saver, route) })
  const key = `__b4_stop_${crypto.randomUUID().replaceAll("-", "")}`
  Reflect.set(globalThis, key, {
    graph,
    opaque: async (_input: unknown, context: { signal: AbortSignal; stopSignal?: AbortSignal }) => {
      entered.release()
      try {
        await held.promise
        expect(context.signal.aborted).toBe(false)
        if (opaque === "failure") throw new Error("independent opaque error")
        return { cancelled: true }
      } finally {
        opaqueFinished = true
      }
    },
  })
  cleanup.push(() => {
    Reflect.deleteProperty(globalThis, key)
  })
  const appRoot = await chatFixtureApp()
  await writeFile(
    join(appRoot, "src/app/chat/index.ts"),
    `export const ${opaque ? "workflow" : "agent"} = globalThis[${JSON.stringify(key)}].${opaque ? "opaque" : "graph"}\n`,
  )
  const modules = await buildStaticModulesForFixture(appRoot)
  const { store: threadsStore } = memoryThreadsStore()
  const updateStatus = threadsStore.updateStatus.bind(threadsStore)
  threadsStore.updateStatus = async (...args) => {
    if (failFinalStatus && (toolFinished || opaqueFinished) && args[1] !== "busy") {
      statusEntered.release()
      await statusHeld.promise
      throw new Error("independent status persistence failed")
    }
    return updateStatus(...args)
  }
  const slots = new Set<string>()
  const admission = () => {
    let owned: string | undefined,
      released = false
    const controller = new AbortController()
    return {
      signal: controller.signal,
      tryAcquire: async (id: string) => {
        if (owned === id) return true
        if (released || slots.has(id)) return false
        slots.add(id)
        owned = id
        return true
      },
      release: async () => {
        if (released) return
        released = true
        if (owned) {
          slots.delete(owned)
          ownerReleased++
        }
        controller.abort(new Error("admission released"))
      },
    }
  }
  const handler = await createRuntimeFetchHandler({
    appRoot,
    config: { backends: { filesystem: inMemoryFilesystem() } },
    modules,
    requestStores: (request) => ({
      checkpointer: saver,
      threadsStore,
      memoryStore: fakeMemoryStore(),
      permissionsStore: fakePermissionsStore(),
      runAdmission: admission(),
      dispose: async () => {
        if (request.headers.get("x-owner") === "run") ownerDisposed++
      },
    }),
  })
  cleanup.push(() => handler.close())
  cleanup.push(() => {
    held.release()
    writeHeld.release()
    statusHeld.release()
  })
  return {
    handler,
    threadsStore,
    entered,
    held,
    writeEntered,
    writeHeld,
    statusEntered,
    statusHeld,
    saver,
    threadId,
    route,
    slots,
    get models() {
      return models
    },
    get next() {
      return next
    },
    get toolFinished() {
      return toolFinished
    },
    get ownerDisposed() {
      return ownerDisposed
    },
    get ownerReleased() {
      return ownerReleased
    },
  }
}

function request(mode: string, route: string, signal?: AbortSignal, owner = true) {
  const path = `/agui/${encodeURIComponent(route)}`
  const body = {
    threadId: "owned",
    runId: crypto.randomUUID(),
    messages: [{ id: "u", role: "user", content: "work" }],
    tools: [],
    context: [],
    state: {},
    forwardedProps: {},
  }
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-owner": owner ? "run" : "probe",
      accept: mode === "agui-proto" ? "application/vnd.ag-ui.event+proto" : "text/event-stream",
    },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  })
}
function events(bytes: Uint8Array, proto = false): Record<string, unknown>[] {
  if (!proto)
    return new TextDecoder()
      .decode(bytes)
      .split("\n\n")
      .flatMap((frame) => {
        const data = frame
          .split("\n")
          .find((line) => line.startsWith("data: "))
          ?.slice(6)
        return data
          ? [
              {
                ...JSON.parse(data),
                __event: frame
                  .split("\n")
                  .find((line) => line.startsWith("event: "))
                  ?.slice(7),
              },
            ]
          : []
      })
  const out: Record<string, unknown>[] = []
  let offset = 0
  while (offset < bytes.length) {
    const length = new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getUint32(0, false)
    offset += 4
    out.push(decode(bytes.subarray(offset, offset + length)) as Record<string, unknown>)
    offset += length
  }
  return out
}

it.each(["agui-sse", "agui-proto"])(
  "%s holds native work, checkpoint writes and request resources through one settled terminal",
  async (mode) => {
    const f = await fixture()
    let settled = false
    const controller = new AbortController()
    const responsePromise = f.handler.fetch(request(mode, f.route, controller.signal))
    const consumption = responsePromise
      .then(async (response) => ({
        status: response.status,
        bytes: new Uint8Array(await response.arrayBuffer()),
      }))
      .then((value) => {
        settled = true
        return value
      })
    await f.entered.promise
    controller.abort()
    await tick()
    expect(settled).toBe(false)
    expect(f.toolFinished).toBe(false)
    expect(f.ownerDisposed).toBe(0)
    expect(f.slots.has("owned")).toBe(true)
    expect(await f.threadsStore.getThread("owned")).toMatchObject({ status: "busy" })
    const conflict = await f.handler.fetch(request("agui-sse", f.route, undefined, false))
    expect(conflict.status).toBe(409)
    f.held.release()
    await f.writeEntered.promise
    await tick()
    expect(f.toolFinished).toBe(true)
    expect(settled).toBe(false)
    expect(f.ownerDisposed).toBe(0)
    expect(f.slots.has("owned")).toBe(true)
    expect((await f.handler.fetch(request("agui-sse", f.route, undefined, false))).status).toBe(409)
    f.writeHeld.release()
    const response = await consumption
    expect(f.next).toBe(0)
    const frames = events(response.bytes, mode === "agui-proto")
    const terminals = frames.filter(
      (frame) => frame.type === "RUN_FINISHED" || frame.type === "RUN_ERROR",
    )
    expect(terminals).toHaveLength(1)
    expect(terminals[0]).toMatchObject({ type: "RUN_FINISHED", outcome: { type: "cancelled" } })
    await expect.poll(() => f.ownerDisposed).toBe(1)
    expect(f.slots.size).toBe(0)
    const head = await f.saver.getTuple({ configurable: { thread_id: "owned", checkpoint_ns: "" } })
    expect(
      readPersistedTurnEnd(
        ((head?.metadata ?? {}) as Record<string, unknown>)[B4_TURN_METADATA_KEY],
      )?.status,
    ).toBe("stopped")
  },
  30_000,
)

it.each(["request", "response"])(
  "an AG-UI %s disconnect requests soft Stop while native execution retains its stores",
  async (mode) => {
    const f = await fixture()
    const controller = new AbortController()
    const response = await f.handler.fetch(request("agui-sse", f.route, controller.signal))
    await f.entered.promise
    const consumed = mode === "request" ? response.arrayBuffer() : undefined
    if (mode === "request") controller.abort()
    else await response.body?.cancel()
    await tick()
    expect(f.ownerDisposed).toBe(0)
    expect(f.slots.has("owned")).toBe(true)
    expect((await f.handler.fetch(request("agui-sse", f.route, undefined, false))).status).toBe(409)
    f.held.release()
    await f.writeEntered.promise
    expect(f.ownerDisposed).toBe(0)
    f.writeHeld.release()
    await consumed
    await expect.poll(() => f.ownerDisposed).toBe(1)
    expect(f.next).toBe(0)
    expect(f.slots.size).toBe(0)
  },
  30_000,
)

// HTTP wait outcomes are exercised with coordinated storage in run-cancellation.test.ts.
it("an AG-UI preflight disconnect dispatches no native model or tool work", async () => {
  const f = await fixture(),
    controller = new AbortController()
  controller.abort()
  const response = await f.handler.fetch(request("agui-sse", f.route, controller.signal))
  expect(response.status).not.toBe(200)
  expect(f.models).toBe(0)
  expect(f.toolFinished).toBe(false)
  await response.arrayBuffer()
  await expect.poll(() => f.ownerDisposed).toBe(1)
  expect(f.slots.size).toBe(0)
})

it.each(["agui-sse", "agui-proto"])(
  "%s keeps a natural opaque result distinct from an observed Stop",
  async (mode) => {
    const f = await fixture("success")
    const controller = new AbortController()
    const response = f.handler.fetch(request(mode, f.route, controller.signal))
    await f.entered.promise
    controller.abort()
    f.held.release()
    const result = await response
    const frames = events(new Uint8Array(await result.arrayBuffer()), mode === "agui-proto")
    expect(frames.at(-1)).toMatchObject({ type: "RUN_FINISHED", outcome: { type: "success" } })
    expect(await f.threadsStore.getThread("owned")).toMatchObject({ status: "idle" })
  },
)

it.each(["agui-sse", "agui-proto"])(
  "%s reports a rejected final status write instead of a clean Stop",
  async (mode) => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {})
    cleanup.push(() => errors.mockRestore())
    const f = await fixture(undefined, true)
    let settled = false
    const controller = new AbortController()
    const consumption = f.handler
      .fetch(request(mode, f.route, controller.signal))
      .then(async (response) => ({
        status: response.status,
        bytes: new Uint8Array(await response.arrayBuffer()),
      }))
      .then((value) => {
        settled = true
        return value
      })
    await f.entered.promise
    controller.abort()
    f.held.release()
    await f.writeEntered.promise
    f.writeHeld.release()
    await f.statusEntered.promise
    await tick()
    expect(settled).toBe(false)
    expect(f.ownerDisposed).toBe(0)
    expect(f.ownerReleased).toBe(0)
    expect((await f.handler.fetch(request("agui-sse", f.route, undefined, false))).status).toBe(409)
    f.statusHeld.release()
    const response = await consumption
    const frames = events(response.bytes, mode === "agui-proto")
    const terminal = frames.filter(
      (frame) => frame.type === "RUN_ERROR" || frame.type === "RUN_FINISHED",
    )
    expect(terminal).toHaveLength(1)
    expect(terminal[0]).toMatchObject({
      type: "RUN_ERROR",
      message: "Run execution failed",
    })
    expect(errors.mock.calls.flat().join("\n")).toContain("independent status persistence failed")
    await expect.poll(() => f.ownerDisposed).toBe(1)
    expect(f.ownerReleased).toBe(1)
    expect(f.next).toBe(0)
    const head = await f.saver.getTuple({ configurable: { thread_id: "owned", checkpoint_ns: "" } })
    expect(
      readPersistedTurnEnd(
        ((head?.metadata ?? {}) as Record<string, unknown>)[B4_TURN_METADATA_KEY],
      ),
    ).toMatchObject({ status: "failed", error: "Run execution failed" })
  },
  30_000,
)

it.each(["agui-sse", "agui-proto"])(
  "%s preserves a primary source error when its final status write also fails",
  async (mode) => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {})
    cleanup.push(() => errors.mockRestore())
    const f = await fixture("failure", true)
    const controller = new AbortController()
    const consumption = f.handler
      .fetch(request(mode, f.route, controller.signal))
      .then(async (response) => ({
        status: response.status,
        bytes: new Uint8Array(await response.arrayBuffer()),
      }))
    await f.entered.promise
    controller.abort()
    f.held.release()
    await f.statusEntered.promise
    f.statusHeld.release()
    const response = await consumption
    const body = JSON.stringify(events(response.bytes, mode === "agui-proto"))
    expect(body).toContain("Run execution failed")
    expect(body).not.toContain("independent")
    const logged = errors.mock.calls.flat().join("\n")
    expect(logged).toContain("independent opaque error")
    expect(logged).not.toContain("independent status persistence failed")
    await expect.poll(() => f.ownerDisposed).toBe(1)
  },
  30_000,
)
