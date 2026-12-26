import { agentBackendAdapter } from "@b4run/langchain/internal/runtime"
import { agent } from "@b4run/sdk"
import type { RuntimeStore } from "@b4run/sdk/agent-protocol"
import { FakeListChatModel } from "@langchain/core/utils/testing"
import { expect, it, vi } from "vitest"
import { invokeProtocolRoute } from "../src/lib/dev/protocol/invoke.ts"
import { createRuntimeRegistryFromManifest } from "../src/lib/dev/runtime-registry-core.ts"
import {
  __resetRouteLoadCachesForTests,
  nodeBootFallbacks,
} from "../src/lib/runtime/execute-route.ts"
import { createExecutionHost } from "../src/lib/runtime/executor.ts"
import { defaultProtocolLimits } from "../src/lib/runtime/protocol-limits.ts"
import { threadId } from "./fixtures/protocol-admission.ts"
import { protocolTransport } from "./fixtures/protocol-transport.ts"

it("checks receipts only for possible no-input forks before dispatching a built-in agent", async () => {
  const t = await protocolTransport()
  const appRoot = t.f.directory
  const routeDir = `${appRoot}/src/app/chat`
  const registry = createRuntimeRegistryFromManifest({
    appRoot,
    routes: [
      {
        id: "/chat",
        pathname: "/chat",
        kind: "agent",
        routeDir,
        entryFile: `${routeDir}/index.ts`,
        segments: [],
      },
    ],
  })
  const descriptor = agent({ model: "gpt-5-mini", systemPrompt: "Respond briefly." })
  vi.doMock("@langchain/openai", () => ({
    ChatOpenAI: class extends FakeListChatModel {
      constructor() {
        super({ responses: ["OK"] })
      }
    },
  }))
  const stream = vi.spyOn(agentBackendAdapter, "stream")
  const boot = {
    appRoot,
    registry,
    middleware: undefined,
    protocolLimits: defaultProtocolLimits,
    boot: {
      bootFallbacks: {
        ...nodeBootFallbacks,
        loadRouteModules: async () => ({
          module: { kind: "agent" as const, entry: descriptor, config: {} },
          tools: [],
          stateFields: undefined,
          memory: null,
        }),
      },
    },
  }
  let omitInput = false,
    transactions = 0,
    receiptLists = 0,
    failure: unknown
  const host = createExecutionHost({
    ...t.f.authority,
    async invoke(context) {
      const store: RuntimeStore = {
        ...context.store,
        transaction(callback) {
          // Count only route setup. Checkpoint and journal work during streaming
          // can legitimately read receipts for other purposes.
          if (stream.mock.calls.length) return context.store.transaction(callback)
          transactions++
          return context.store.transaction((tx) => {
            const list = tx.receipts.list.bind(tx.receipts)
            tx.receipts.list = () => {
              receiptLists++
              return list()
            }
            return callback(tx)
          })
        },
      }
      const { input: _input, ...withoutInput } = context.run.run
      try {
        return await invokeProtocolRoute(
          boot,
          {
            ...context,
            store,
            ...(omitInput ? { run: { ...context.run, run: withoutInput } } : {}),
          },
          t.service.permissions,
          async () => [],
        )
      } catch (error) {
        failure = error
        throw error
      }
    },
  })
  async function dispatch(id: string, expectedInput: unknown, expectedLists: number) {
    transactions = 0
    receiptLists = 0
    stream.mockClear()
    await host.tick()
    await host.idle()
    if (failure) throw failure
    expect(stream).toHaveBeenCalledOnce()
    expect(stream.mock.calls[0]?.[1]).toEqual(expectedInput)
    expect(receiptLists).toBe(expectedLists)
    const state = await t.f.snapshot(id)
    expect(state.runs[0]?.run.status).toBe("success")
    return state.thread?.headCheckpointId
  }
  try {
    const initial = { messages: [{ id: "seed", role: "user", content: "hello" }] }
    await t.start(initial)
    const checkpointId = await dispatch(threadId, initial, 0)
    expect(checkpointId).toBeTruthy()
    const ordinaryTransactions = transactions
    async function fork(
      params: { input?: unknown },
      expectedInput: unknown,
      expectedLists: number,
    ) {
      const result = await t.command("state.fork", { checkpointId, ...params })
      expect(result.type).toBe("success")
      await dispatch(result.result.threadId, expectedInput, expectedLists)
      expect(transactions).toBe(ordinaryTransactions + expectedLists)
    }
    const next = { messages: [{ id: "branch", role: "user", content: "continue" }] }
    await fork({ input: next }, next, 0)
    await fork({}, { messages: [] }, 1)
    // The fixture admits scalars. Observe them at dispatch before graph schema validation.
    for (const input of [false, 0, null]) {
      stream.mockImplementationOnce(async function* () {
        yield { type: "done", data: {} }
      })
      await fork({ input }, input, input === null ? 1 : 0)
    }
    // The Run schema also permits the input field to be absent.
    omitInput = true
    await fork({}, { messages: [] }, 1)
  } finally {
    await host.close()
    await t.close()
    stream.mockRestore()
    vi.doUnmock("@langchain/openai")
    __resetRouteLoadCachesForTests()
  }
}, 30000)
