import { agent } from "@b4run/sdk"
import { AIMessage } from "@langchain/core/messages"
import { MemorySaver } from "@langchain/langgraph"
import { describe, expect, test, vi } from "vitest"
import { z } from "zod"
import {
  __resetMaterializedAgentsForTests,
  executeAgent,
  materializeAgentGraph,
  streamAgent,
} from "../src/agent-adapter.ts"

async function collectCustomEvents(
  metadata?: Record<string, unknown>,
  extraCapabilityPayloads: readonly unknown[] = [],
) {
  const inheritedEvent = Object.assign(Object.create({ event: "inherited" }), {
    data: "invalid",
  })
  const entry = {
    invoke: vi.fn(),
    async *streamEvents() {
      yield {
        event: "on_tool_end",
        run_id: "tool-1",
        name: "writeTodos",
        data: { output: { todos: ["legacy"] } },
      }
      yield {
        event: "on_custom_event",
        run_id: "custom-1",
        name: "b4.capability",
        data: { event: "plan_update", data: { todos: ["one"] } },
        ...(metadata ? { metadata } : {}),
      }
      yield {
        event: "on_custom_event",
        run_id: "custom-2",
        name: "b4.capability",
        data: { event: 42, data: "invalid" },
        ...(metadata ? { metadata } : {}),
      }
      yield {
        event: "on_custom_event",
        run_id: "custom-3",
        name: "b4.capability",
        data: inheritedEvent,
        ...(metadata ? { metadata } : {}),
      }
      yield {
        event: "on_custom_event",
        run_id: "custom-4",
        name: "other.event",
        data: { event: "ignored", data: "invalid" },
        ...(metadata ? { metadata } : {}),
      }
      for (const [index, data] of extraCapabilityPayloads.entries()) {
        yield {
          event: "on_custom_event",
          run_id: `custom-extra-${index}`,
          name: "b4.capability",
          data,
          ...(metadata ? { metadata } : {}),
        }
      }
      yield {
        event: "on_chain_end",
        run_id: "root",
        name: "LangGraph",
        data: { output: { ok: true } },
      }
    },
  }
  const chunks = []
  for await (const chunk of streamAgent({
    checkpointer: new MemorySaver(),
    entry,
    input: { question: "hi" },
    routeParamNames: [],
    signal: new AbortController().signal,
    streamTransformers: [
      {
        observes: "tool_result",
        transform: async function* () {
          yield { event: "plan_update", data: { todos: ["legacy"] } }
        },
      },
    ],
    tools: [],
  })) {
    chunks.push(chunk)
  }
  return chunks
}

describe("capability custom events", () => {
  test("maps a valid root capability payload and ignores malformed payloads", async () => {
    await expect(collectCustomEvents()).resolves.toEqual([
      {
        type: "tool_result",
        data: { id: "tool-1", name: "writeTodos", output: { todos: ["legacy"] } },
      },
      { type: "plan_update", data: { todos: ["one"] } },
      { type: "done", data: { ok: true } },
    ])
  })

  test("namespaces a child capability payload from B4.run subagent metadata", async () => {
    const chunks = await collectCustomEvents({
      b4: {
        subagent_stack: [{ callId: "call-1", name: "researcher", routeId: "/researcher" }],
      },
    })

    expect(chunks[1]).toEqual({
      type: "subagent.plan_update",
      data: {
        call_id: "call-1",
        subagent: "researcher",
        route_id: "/researcher",
        depth: 1,
        todos: ["one"],
      },
    })
  })

  test("projects only safe non-reserved capability event names", async () => {
    const invalidNames = [
      "line\nbreak",
      "line\rbreak",
      "control\u0007bell",
      "has space",
      "chunk",
      "token",
      "message_end",
      "tool_call",
      "tool_result",
      "interrupt",
      "done",
      "subagent.plan_update",
    ]
    const chunks = await collectCustomEvents(undefined, [
      { event: "memory.plan-updated", data: "accepted" },
      ...invalidNames.map((event) => ({ event, data: "rejected" })),
    ])

    expect(chunks).toEqual([
      {
        type: "tool_result",
        data: { id: "tool-1", name: "writeTodos", output: { todos: ["legacy"] } },
      },
      { type: "plan_update", data: { todos: ["one"] } },
      { type: "memory.plan-updated", data: "accepted" },
      { type: "done", data: { ok: true } },
    ])
  })

  test("strips the child's tool-call id from a namespaced capability chunk", async () => {
    const chunks = await collectCustomEvents(
      {
        b4: {
          subagent_stack: [{ callId: "call-child", name: "researcher", routeId: "/researcher" }],
        },
      },
      [{ event: "plan_update", data: { todos: ["child"], tool_call_id: "call_child_writeTodos" } }],
    )

    const childPlan = chunks.find(
      (chunk) =>
        chunk.type === "subagent.plan_update" &&
        Array.isArray((chunk.data as { todos?: unknown }).todos) &&
        (chunk.data as { todos: unknown[] }).todos[0] === "child",
    )
    expect(childPlan).toBeDefined()
    expect(Object.hasOwn(childPlan?.data ?? {}, "tool_call_id")).toBe(false)
    expect(childPlan?.data).toMatchObject({
      todos: ["child"],
      call_id: "call-child",
      subagent: "researcher",
      route_id: "/researcher",
    })
  })

  test("keeps the root's tool-call id on an unnamespaced capability chunk", async () => {
    const chunks = await collectCustomEvents(undefined, [
      { event: "plan_update", data: { todos: ["root"], tool_call_id: "call_writeTodos_0_1" } },
    ])

    const rootPlan = chunks.find(
      (chunk) =>
        chunk.type === "plan_update" &&
        Array.isArray((chunk.data as { todos?: unknown }).todos) &&
        (chunk.data as { todos: unknown[] }).todos[0] === "root",
    )
    expect(rootPlan).toBeDefined()
    expect((rootPlan?.data as { tool_call_id?: unknown })?.tool_call_id).toBe("call_writeTodos_0_1")
  })
})

describe("native subagent event projection", () => {
  const metadata = {
    b4: {
      subagent_stack: [
        { callId: "call-outer", name: "planner", routeId: "/planner" },
        { callId: "call-child", name: "researcher", routeId: "/planner/researcher" },
      ],
    },
  }

  test("projects child events exactly once and leaves the parent task correlated at root", async () => {
    const entry = {
      invoke: vi.fn(),
      async *streamEvents() {
        yield {
          event: "on_chat_model_stream",
          run_id: "parent-model",
          name: "parent-model",
          data: { chunk: { content: "Parent " } },
        }
        yield {
          event: "on_tool_start",
          run_id: "parent-task-run",
          name: "task",
          data: { input: { subagent: "researcher", input: "Investigate" } },
        }
        yield {
          event: "on_custom_event",
          run_id: "child-start",
          name: "b4.subagent",
          data: {
            phase: "start",
            call_id: "call-child",
            tool_run_id: "parent-task-run",
            subagent: "researcher",
            route_id: "/planner/researcher",
            depth: 2,
          },
          parent_ids: ["root-run", "parent-task-run"],
        }
        yield {
          event: "on_chain_start",
          run_id: "child-graph",
          name: "LangGraph",
          data: { input: {} },
          metadata,
          parent_ids: ["root-run", "parent-task-run"],
        }
        yield {
          event: "on_chat_model_stream",
          run_id: "child-model",
          name: "child-model",
          data: { chunk: { content: "Child token" } },
          metadata,
          parent_ids: ["root-run", "parent-task-run", "child-graph"],
        }
        yield {
          event: "on_tool_start",
          run_id: "child-tool-run",
          name: "readFile",
          data: { input: { path: "evidence.md" } },
          metadata,
          parent_ids: ["root-run", "parent-task-run", "child-graph"],
        }
        yield {
          event: "on_tool_end",
          run_id: "child-tool-run",
          name: "readFile",
          data: { output: "evidence" },
          metadata,
          parent_ids: ["root-run", "parent-task-run", "child-graph"],
        }
        yield {
          event: "on_custom_event",
          run_id: "child-capability",
          name: "b4.capability",
          data: { event: "plan_update", data: { todos: ["inspect"] } },
          metadata,
          parent_ids: ["root-run", "parent-task-run", "child-graph"],
        }
        yield {
          event: "on_chain_end",
          run_id: "child-graph",
          name: "LangGraph",
          data: { output: { child: true } },
          metadata,
          parent_ids: ["root-run", "parent-task-run"],
        }
        yield {
          event: "on_custom_event",
          run_id: "child-end",
          name: "b4.subagent",
          data: {
            phase: "end",
            call_id: "call-child",
            tool_run_id: "parent-task-run",
            subagent: "researcher",
            route_id: "/planner/researcher",
            depth: 2,
            final_message: "evidence",
          },
          parent_ids: ["root-run", "parent-task-run"],
        }
        yield {
          event: "on_tool_end",
          run_id: "parent-task-run",
          name: "task",
          data: { output: "evidence" },
        }
        yield {
          event: "on_chain_end",
          run_id: "root-run",
          name: "LangGraph",
          data: { output: { root: true } },
          parent_ids: [],
        }
      },
    }

    const chunks = []
    for await (const chunk of streamAgent({
      checkpointer: new MemorySaver(),
      entry,
      input: { question: "hi" },
      routeParamNames: [],
      signal: new AbortController().signal,
      tools: [],
    })) {
      chunks.push(chunk)
    }

    const childIdentity = {
      call_id: "call-child",
      subagent: "researcher",
      route_id: "/planner/researcher",
      depth: 2,
    }
    expect(chunks).toEqual([
      { type: "token", data: "Parent ", messageId: "parent-model" },
      { type: "subagent.start", data: childIdentity },
      // A child's text is framed like root text: a token with its invocation id…
      {
        type: "subagent.token",
        data: { ...childIdentity, data: "Child token", messageId: "child-model" },
      },
      // …and a child tool runs through the same announce/result pairing. With
      // no child on_chat_model_end in this fixture, the held on_tool_start
      // resolves at on_tool_end under the execution run id, exactly as root
      // does for a resume replay.
      {
        type: "subagent.tool_call",
        data: {
          ...childIdentity,
          id: "child-tool-run",
          name: "readFile",
          input: { path: "evidence.md" },
        },
      },
      {
        type: "subagent.tool_result",
        data: {
          ...childIdentity,
          id: "child-tool-run",
          name: "readFile",
          output: "evidence",
        },
      },
      {
        type: "subagent.plan_update",
        data: { ...childIdentity, todos: ["inspect"] },
      },
      {
        type: "subagent.end",
        data: { ...childIdentity, final_message: "evidence" },
      },
      {
        type: "tool_call",
        data: {
          id: "parent-task-run",
          name: "task",
          input: { subagent: "researcher", input: "Investigate" },
        },
      },
      {
        type: "tool_result",
        data: { id: "parent-task-run", name: "task", output: "evidence" },
      },
      { type: "done", data: { root: true } },
    ])
    expect(chunks.filter(({ type }) => type === "token")).toEqual([
      { type: "token", data: "Parent ", messageId: "parent-model" },
    ])
    expect(chunks.filter(({ type }) => type === "tool_call")).toHaveLength(1)
    expect(chunks.filter(({ type }) => type === "tool_result")).toHaveLength(1)
  })

  test("a child model turn announces its tool calls under the model's logical id and ends its message", async () => {
    const entry = {
      invoke: vi.fn(),
      async *streamEvents() {
        yield {
          event: "on_chat_model_stream",
          run_id: "child-model",
          name: "child-model",
          data: {
            chunk: {
              content: [
                { type: "thinking", thinking: "look it up", index: 0 },
                { type: "text", text: "Searching", index: 1 },
              ],
              tool_call_chunks: [{ id: "call_search_1", name: "search", args: '{"q":', index: 0 }],
            },
          },
          metadata,
        }
        yield {
          event: "on_chat_model_stream",
          run_id: "child-model",
          name: "child-model",
          data: { chunk: { content: [], tool_call_chunks: [{ args: '"agents"}', index: 0 }] } },
          metadata,
        }
        yield {
          event: "on_chat_model_end",
          run_id: "child-model",
          name: "child-model",
          data: {
            output: {
              content: "Searching",
              tool_calls: [{ id: "call_search_1", name: "search", args: { q: "agents" } }],
              usage_metadata: { input_tokens: 3, output_tokens: 2 },
            },
          },
          metadata,
        }
        yield {
          event: "on_tool_start",
          run_id: "search-run",
          name: "search",
          data: { input: { q: "agents" } },
          metadata,
        }
        yield {
          event: "on_tool_end",
          run_id: "search-run",
          name: "search",
          data: { output: { tool_call_id: "call_search_1", content: "3 hits" } },
          metadata,
        }
        yield { event: "on_chain_end", run_id: "root", name: "LangGraph", data: { output: {} } }
      },
    }
    const chunks = []
    for await (const chunk of streamAgent({
      checkpointer: new MemorySaver(),
      entry,
      input: { question: "hi" },
      routeParamNames: [],
      signal: new AbortController().signal,
      tools: [],
    })) {
      chunks.push(chunk)
    }
    const id = {
      call_id: "call-child",
      subagent: "researcher",
      route_id: "/planner/researcher",
      depth: 2,
    }
    const args = chunks.filter((chunk) => chunk.type === "subagent.tool_call_args")
    expect(args.length).toBeGreaterThan(0)
    for (const chunk of args) {
      expect(chunk.data).toMatchObject({ ...id, id: "call_search_1", name: "search" })
    }
    expect(args.map((chunk) => (chunk.data as { delta: string }).delta).join("")).toBe(
      '{"q":"agents"}',
    )
    expect(chunks.filter((chunk) => chunk.type !== "subagent.tool_call_args")).toEqual([
      { type: "subagent.reasoning", data: { ...id, data: "look it up", messageId: "child-model" } },
      { type: "subagent.token", data: { ...id, data: "Searching", messageId: "child-model" } },
      {
        type: "subagent.usage",
        data: { ...id, usage_metadata: { input_tokens: 3, output_tokens: 2 } },
      },
      { type: "subagent.message_end", data: { ...id, messageId: "child-model" } },
      {
        type: "subagent.tool_call",
        data: {
          ...id,
          id: "call_search_1",
          name: "search",
          input: { q: "agents" },
          messageId: "child-model",
        },
      },
      {
        type: "subagent.tool_result",
        data: {
          ...id,
          id: "call_search_1",
          name: "search",
          output: { tool_call_id: "call_search_1", content: "3 hits" },
        },
      },
      { type: "done", data: {} },
    ])
  })

  test("treats malformed B4.run stacks as root metadata", async () => {
    const malformedMetadata = {
      b4: {
        subagent_stack: [
          { callId: "valid", name: "researcher", routeId: "/researcher" },
          { callId: "", name: "nested", routeId: "/researcher/nested" },
        ],
      },
    }
    const entry = {
      invoke: vi.fn(),
      async *streamEvents() {
        yield {
          event: "on_chat_model_stream",
          run_id: "model",
          name: "model",
          data: { chunk: { content: "root token" } },
          metadata: malformedMetadata,
          parent_ids: ["root"],
        }
        yield {
          event: "on_custom_event",
          run_id: "capability",
          name: "b4.capability",
          data: { event: "plan_update", data: { todos: ["root"] } },
          metadata: malformedMetadata,
          parent_ids: ["root"],
        }
      },
    }

    const chunks = []
    for await (const chunk of streamAgent({
      checkpointer: new MemorySaver(),
      entry,
      input: { question: "hi" },
      routeParamNames: [],
      signal: new AbortController().signal,
      tools: [],
    })) {
      chunks.push(chunk)
    }

    expect(chunks).toEqual([
      { type: "token", data: "root token", messageId: "model" },
      { type: "plan_update", data: { todos: ["root"] } },
      { type: "done", data: undefined },
    ])
  })

  test("correlates metadata-less native child errors without crossing parallel siblings", async () => {
    const researcherMetadata = {
      b4: {
        subagent_stack: [{ callId: "call-researcher", name: "researcher", routeId: "/researcher" }],
      },
    }
    const writerMetadata = {
      b4: {
        subagent_stack: [{ callId: "call-writer", name: "writer", routeId: "/writer" }],
      },
    }
    const graphInterrupt = (
      ...interrupts: Array<{ id: string; value: Record<string, unknown> }>
    ): Error & { interrupts: Array<{ id: string; value: Record<string, unknown> }> } =>
      Object.assign(new Error("GraphInterrupt"), {
        name: "GraphInterrupt",
        interrupts,
      })
    const entry = {
      invoke: vi.fn(),
      async *streamEvents() {
        yield {
          event: "on_custom_event",
          run_id: "shared-custom-event-run",
          name: "b4.subagent",
          data: {
            phase: "start",
            call_id: "call-researcher",
            tool_run_id: "task-run-researcher",
            subagent: "researcher",
            route_id: "/researcher",
            depth: 1,
          },
          metadata: researcherMetadata,
        }
        yield {
          event: "on_custom_event",
          run_id: "shared-custom-event-run",
          name: "b4.subagent",
          data: {
            phase: "start",
            call_id: "call-writer",
            tool_run_id: "task-run-writer",
            subagent: "writer",
            route_id: "/writer",
            depth: 1,
          },
          metadata: writerMetadata,
        }
        yield {
          event: "on_tool_error",
          run_id: "task-run-researcher",
          name: "task",
          data: {
            error: graphInterrupt(
              {
                id: "native-tool-id",
                value: {
                  interruptId: "perm-tool",
                  kind: "tool",
                  detail: { toolName: "writeFile" },
                },
              },
              {
                id: "native-path-id",
                value: {
                  interruptId: "perm-path",
                  kind: "path",
                  callId: "existing-path-call",
                  detail: { path: "evidence.md" },
                },
              },
              {
                id: "native-subagent-id",
                value: {
                  interruptId: "perm-subagent",
                  kind: "subagent",
                  callId: "resolver-call-id",
                  detail: { subagentName: "reviewer" },
                },
              },
            ),
          },
        }
        yield {
          event: "on_tool_error",
          run_id: "task-run-writer",
          name: "task",
          data: {
            error: graphInterrupt(
              {
                id: "native-command-id",
                value: {
                  interruptId: "perm-command",
                  kind: "command",
                  detail: { command: "pwd" },
                },
              },
              {
                id: "native-memory-id",
                value: {
                  interruptId: "perm-memory",
                  kind: "memory",
                  detail: { namespace: "facts" },
                },
              },
            ),
          },
        }
        yield {
          event: "on_tool_error",
          run_id: "tools-node",
          name: "tools",
          data: {
            error: graphInterrupt({
              id: "native-shared-id",
              value: {
                interruptId: "perm-shared",
                kind: "memory",
                detail: { namespace: "shared" },
              },
            }),
          },
        }
      },
    }

    const chunks = []
    for await (const chunk of streamAgent({
      checkpointer: new MemorySaver(),
      entry,
      input: { question: "hi" },
      routeParamNames: [],
      signal: new AbortController().signal,
      tools: [],
    })) {
      chunks.push(chunk)
    }

    expect(chunks).toEqual([
      {
        type: "subagent.start",
        data: {
          call_id: "call-researcher",
          subagent: "researcher",
          route_id: "/researcher",
          depth: 1,
        },
      },
      {
        type: "subagent.start",
        data: {
          call_id: "call-writer",
          subagent: "writer",
          route_id: "/writer",
          depth: 1,
        },
      },
      {
        type: "interrupt",
        data: {
          interruptId: "perm-tool",
          kind: "tool",
          callId: "call-researcher",
          detail: { toolName: "writeFile" },
        },
      },
      {
        type: "interrupt",
        data: {
          interruptId: "perm-path",
          kind: "path",
          callId: "existing-path-call",
          detail: { path: "evidence.md" },
        },
      },
      {
        type: "interrupt",
        data: {
          interruptId: "perm-subagent",
          kind: "subagent",
          callId: "resolver-call-id",
          detail: { subagentName: "reviewer" },
        },
      },
      {
        type: "interrupt",
        data: {
          interruptId: "perm-command",
          kind: "command",
          callId: "call-writer",
          detail: { command: "pwd" },
        },
      },
      {
        type: "interrupt",
        data: {
          interruptId: "perm-memory",
          kind: "memory",
          callId: "call-writer",
          detail: { namespace: "facts" },
        },
      },
      {
        type: "interrupt",
        data: {
          interruptId: "perm-shared",
          kind: "memory",
          detail: { namespace: "shared" },
        },
      },
      { type: "done", data: undefined },
    ])
  })
})

describe("executeAgent with B4Agent descriptors", () => {
  test("materializes v2 agents so parallel tool calls have independent graph tasks", async () => {
    const createAgent = vi.fn(() => ({ invoke: vi.fn() }))
    vi.doMock("langchain", async (importOriginal) => ({
      ...(await importOriginal<typeof import("langchain")>()),
      createAgent,
    }))
    vi.doMock("@langchain/openai", () => ({
      ChatOpenAI: class {},
    }))
    __resetMaterializedAgentsForTests()

    try {
      await materializeAgentGraph({
        checkpointer: new MemorySaver(),
        descriptor: agent({ model: "gpt-5-mini", systemPrompt: "Test." }),
        tools: [],
      })

      expect(createAgent).toHaveBeenCalledWith(expect.objectContaining({ version: "v2" }))
    } finally {
      __resetMaterializedAgentsForTests()
      vi.doUnmock("langchain")
      vi.doUnmock("@langchain/openai")
    }
  })

  test("does not reuse a compiled graph across distinct subagent resolvers", async () => {
    const createAgent = vi.fn(() => ({ invoke: vi.fn() }))
    vi.doMock("langchain", async (importOriginal) => ({
      ...(await importOriginal<typeof import("langchain")>()),
      createAgent,
    }))
    vi.doMock("@langchain/openai", () => ({
      ChatOpenAI: class {},
    }))
    __resetMaterializedAgentsForTests()

    const descriptor = agent({ model: "gpt-5-mini", systemPrompt: "Test." })
    const checkpointer = new MemorySaver()
    const task = {
      name: "task",
      schema: z.object({ subagent: z.string(), input: z.string() }),
      run: async () => "placeholder",
    }
    const firstResolver = vi.fn(async () => ({
      ok: false as const,
      message: "first resolver",
    }))
    const secondResolver = vi.fn(async () => ({
      ok: false as const,
      message: "second resolver",
    }))

    try {
      const first = await materializeAgentGraph({
        checkpointer,
        descriptor,
        subagentResolver: firstResolver,
        tools: [task],
      })
      const second = await materializeAgentGraph({
        checkpointer,
        descriptor,
        subagentResolver: secondResolver,
        tools: [task],
      })

      expect(createAgent).toHaveBeenCalledTimes(2)
      expect(second).not.toBe(first)
    } finally {
      __resetMaterializedAgentsForTests()
      vi.doUnmock("langchain")
      vi.doUnmock("@langchain/openai")
    }
  })

  test("does not reuse a compiled graph when stream transformers change", async () => {
    const createAgent = vi.fn(() => ({ invoke: vi.fn() }))
    vi.doMock("langchain", async (importOriginal) => ({
      ...(await importOriginal<typeof import("langchain")>()),
      createAgent,
    }))
    vi.doMock("@langchain/openai", () => ({
      ChatOpenAI: class {},
    }))
    __resetMaterializedAgentsForTests()

    const descriptor = agent({ model: "gpt-5-mini", systemPrompt: "Test." })
    const tool = { name: "probe", run: async () => "ok" }
    const firstTransformer = {
      observes: "tool_result" as const,
      transform: async function* () {
        yield { event: "first", data: 1 }
      },
    }
    const secondTransformer = {
      observes: "tool_result" as const,
      transform: async function* () {
        yield { event: "second", data: 2 }
      },
    }

    try {
      const first = await materializeAgentGraph({
        checkpointer: new MemorySaver(),
        descriptor,
        streamTransformers: [firstTransformer],
        tools: [tool],
      })
      const second = await materializeAgentGraph({
        checkpointer: new MemorySaver(),
        descriptor,
        streamTransformers: [secondTransformer],
        tools: [tool],
      })

      expect(createAgent).toHaveBeenCalledTimes(2)
      expect(second).not.toBe(first)
    } finally {
      __resetMaterializedAgentsForTests()
      vi.doUnmock("langchain")
      vi.doUnmock("@langchain/openai")
    }
  })

  test("B4Agent descriptor is recognized and does not throw invoke error", async () => {
    let openAIModel: unknown

    vi.doMock("langchain", async (importOriginal) => ({
      ...(await importOriginal<typeof import("langchain")>()),
      createAgent: vi.fn((options: { model: unknown }) => {
        openAIModel = options.model
        return {
          invoke: vi.fn().mockResolvedValue(new AIMessage({ content: "OpenAI!" })),
        }
      }),
    }))
    vi.doMock("@langchain/openai", () => ({
      ChatOpenAI: class {
        readonly options: Record<string, unknown>

        constructor(options: Record<string, unknown>) {
          this.options = options
        }
      },
    }))

    const descriptor = agent({
      model: "gpt-4o-mini",
      systemPrompt: "You are helpful.",
    })

    const result = await executeAgent({
      checkpointer: new MemorySaver(),
      entry: descriptor,
      input: { question: "hi" },
      routeParamNames: [],
      signal: new AbortController().signal,
      tools: [],
    }).finally(() => {
      vi.doUnmock("langchain")
      vi.doUnmock("@langchain/openai")
    })

    expect((result as AIMessage).content).toBe("OpenAI!")
    expect((openAIModel as { options: Record<string, unknown> }).options).toEqual({
      model: "gpt-4o-mini",
      outputVersion: "v0",
      // No `retry` on the descriptor: 3 attempts per model call.
      maxRetries: 2,
      onFailedAttempt: expect.any(Function),
    })
  })

  test("B4Agent descriptor explicit provider overrides model inference", async () => {
    let groqModel: unknown

    vi.doMock("langchain", async (importOriginal) => ({
      ...(await importOriginal<typeof import("langchain")>()),
      createAgent: vi.fn((options: { model: unknown }) => {
        groqModel = options.model
        return {
          invoke: vi.fn().mockResolvedValue(new AIMessage({ content: "Groq!" })),
        }
      }),
    }))
    vi.doMock("@langchain/openai", () => ({
      ChatOpenAI: class {
        constructor() {
          throw new Error("ChatOpenAI should not materialize explicit Groq provider")
        }
      },
    }))
    vi.doMock("@langchain/groq", () => ({
      ChatGroq: class {
        readonly options: Record<string, unknown>

        constructor(options: Record<string, unknown>) {
          this.options = options
        }
      },
    }))

    const descriptor = agent({
      provider: "groq",
      model: "gpt-4o-mini",
      systemPrompt: "You are helpful.",
    })

    const result = await executeAgent({
      checkpointer: new MemorySaver(),
      entry: descriptor,
      input: { question: "hi" },
      routeParamNames: [],
      signal: new AbortController().signal,
      tools: [],
    }).finally(() => {
      vi.doUnmock("langchain")
      vi.doUnmock("@langchain/openai")
      vi.doUnmock("@langchain/groq")
    })

    expect((result as AIMessage).content).toBe("Groq!")
    expect((groqModel as { options: Record<string, unknown> }).options).toEqual({
      model: "gpt-4o-mini",
      outputVersion: "v0",
      // No `retry` on the descriptor: 3 attempts per model call.
      maxRetries: 2,
      onFailedAttempt: expect.any(Function),
    })
  })

  test("B4Agent descriptor rejects explicit falsy invalid provider", async () => {
    vi.doMock("@langchain/openai", () => ({
      ChatOpenAI: class {
        constructor() {
          throw new Error("ChatOpenAI should not materialize invalid explicit provider")
        }
      },
    }))

    const descriptor = agent({
      provider: "" as never,
      model: "gpt-4o-mini",
      systemPrompt: "You are helpful.",
    })

    const error = await executeAgent({
      checkpointer: new MemorySaver(),
      entry: descriptor,
      input: { question: "hi" },
      routeParamNames: [],
      signal: new AbortController().signal,
      tools: [],
    })
      .catch((e: Error) => e)
      .finally(() => {
        vi.doUnmock("@langchain/openai")
      })

    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toContain('Unsupported agent provider ""')
    expect((error as Error).message).not.toContain("ChatOpenAI")
  })

  test("B4Agent descriptor infers non-OpenAI provider from model", async () => {
    let anthropicModel: unknown

    vi.doMock("langchain", async (importOriginal) => ({
      ...(await importOriginal<typeof import("langchain")>()),
      createAgent: vi.fn((options: { model: unknown }) => {
        anthropicModel = options.model
        return {
          invoke: vi.fn().mockResolvedValue(new AIMessage({ content: "Anthropic!" })),
        }
      }),
    }))
    vi.doMock("@langchain/openai", () => ({
      ChatOpenAI: class {
        constructor() {
          throw new Error("ChatOpenAI should not materialize inferred non-OpenAI provider")
        }
      },
    }))
    vi.doMock("@langchain/anthropic", () => ({
      ChatAnthropic: class {
        readonly options: Record<string, unknown>

        constructor(options: Record<string, unknown>) {
          this.options = options
        }
      },
    }))

    const descriptor = agent({
      model: "claude-sonnet-4-5",
      systemPrompt: "You are helpful.",
    })

    const result = await executeAgent({
      checkpointer: new MemorySaver(),
      entry: descriptor,
      input: { question: "hi" },
      routeParamNames: [],
      signal: new AbortController().signal,
      tools: [],
    }).finally(() => {
      vi.doUnmock("langchain")
      vi.doUnmock("@langchain/openai")
      vi.doUnmock("@langchain/anthropic")
    })

    expect((result as AIMessage).content).toBe("Anthropic!")
    expect((anthropicModel as { options: Record<string, unknown> }).options).toEqual({
      model: "claude-sonnet-4-5",
      outputVersion: "v0",
      // No `retry` on the descriptor: 3 attempts per model call.
      maxRetries: 2,
      onFailedAttempt: expect.any(Function),
    })
  })

  test("legacy agent with invoke() still works", async () => {
    const mockAgent = {
      invoke: vi.fn().mockResolvedValue(new AIMessage({ content: "Legacy!" })),
    }

    const result = await executeAgent({
      checkpointer: new MemorySaver(),
      entry: mockAgent,
      input: { question: "hi" },
      routeParamNames: [],
      signal: new AbortController().signal,
      tools: [],
    })

    expect(mockAgent.invoke).toHaveBeenCalled()
    expect((result as AIMessage).content).toBe("Legacy!")
  })

  test("route params are separated from agent input", async () => {
    const mockAgent = {
      invoke: vi.fn().mockResolvedValue(new AIMessage({ content: "ok" })),
    }

    await executeAgent({
      checkpointer: new MemorySaver(),
      entry: mockAgent,
      input: { tenant: "acme", question: "hello" },
      routeParamNames: ["tenant"],
      signal: new AbortController().signal,
      tools: [],
    })

    const call = mockAgent.invoke.mock.calls[0]
    const invokeInput = call?.[0] as { messages: Array<{ content: string }> }
    const invokeConfig = call?.[1] as { configurable?: Record<string, unknown> }
    expect(invokeInput?.messages[0]?.content).toBe("hello")
    expect(invokeConfig?.configurable).toEqual({ tenant: "acme" })
  })

  test("recursionLimit from the descriptor is passed into the graph config", async () => {
    const invoke = vi.fn().mockResolvedValue(new AIMessage({ content: "ok" }))
    vi.doMock("langchain", async (importOriginal) => ({
      ...(await importOriginal<typeof import("langchain")>()),
      createAgent: vi.fn(() => ({ invoke })),
    }))
    vi.doMock("@langchain/openai", () => ({
      ChatOpenAI: class {
        constructor(public options: Record<string, unknown>) {}
      },
    }))

    const descriptor = agent({
      model: "gpt-4o-mini",
      systemPrompt: "You are helpful.",
      recursionLimit: 123,
    })

    await executeAgent({
      checkpointer: new MemorySaver(),
      entry: descriptor,
      input: { question: "hi" },
      routeParamNames: [],
      signal: new AbortController().signal,
      tools: [],
    }).finally(() => {
      vi.doUnmock("langchain")
      vi.doUnmock("@langchain/openai")
    })

    const invokeConfig = invoke.mock.calls[0]?.[1] as { recursionLimit?: number }
    expect(invokeConfig?.recursionLimit).toBe(123)
  })

  test("no recursionLimit leaves the graph config default (unset)", async () => {
    const invoke = vi.fn().mockResolvedValue(new AIMessage({ content: "ok" }))
    vi.doMock("langchain", async (importOriginal) => ({
      ...(await importOriginal<typeof import("langchain")>()),
      createAgent: vi.fn(() => ({ invoke })),
    }))
    vi.doMock("@langchain/openai", () => ({
      ChatOpenAI: class {
        constructor(public options: Record<string, unknown>) {}
      },
    }))

    const descriptor = agent({ model: "gpt-4o-mini", systemPrompt: "You are helpful." })

    await executeAgent({
      checkpointer: new MemorySaver(),
      entry: descriptor,
      input: { question: "hi" },
      routeParamNames: [],
      signal: new AbortController().signal,
      tools: [],
    }).finally(() => {
      vi.doUnmock("langchain")
      vi.doUnmock("@langchain/openai")
    })

    const invokeConfig = invoke.mock.calls[0]?.[1] as { recursionLimit?: number }
    expect(invokeConfig?.recursionLimit).toBeUndefined()
  })
})

describe("logical-identity root tool projection", () => {
  function streamOf(events: readonly Record<string, unknown>[]) {
    return {
      invoke: vi.fn(),
      async *streamEvents() {
        yield* events
      },
    }
  }

  async function collect(entry: { invoke: unknown; streamEvents: unknown }) {
    const chunks = []
    for await (const chunk of streamAgent({
      checkpointer: new MemorySaver(),
      entry: entry as never,
      input: { question: "hi" },
      routeParamNames: [],
      signal: new AbortController().signal,
      tools: [],
    })) {
      chunks.push(chunk)
    }
    return chunks
  }

  test("announces root calls from on_chat_model_end and keys results by the ToolMessage id", async () => {
    const entry = streamOf([
      {
        event: "on_chat_model_end",
        run_id: "model-1",
        name: "model",
        data: {
          output: {
            content: "",
            tool_calls: [{ id: "call_probe_1", name: "probe", args: { q: "x" } }],
          },
        },
      },
      {
        event: "on_tool_start",
        run_id: "probe-run-1",
        name: "probe",
        data: { input: { q: "x" } },
      },
      {
        event: "on_tool_end",
        run_id: "probe-run-1",
        name: "probe",
        data: { output: { tool_call_id: "call_probe_1", content: "probe-ok" } },
      },
      { event: "on_chain_end", run_id: "root", name: "LangGraph", data: { output: { ok: true } } },
    ])

    await expect(collect(entry)).resolves.toEqual([
      {
        type: "tool_call",
        data: { id: "call_probe_1", name: "probe", input: { q: "x" }, messageId: "model-1" },
      },
      {
        type: "tool_result",
        data: {
          id: "call_probe_1",
          name: "probe",
          output: { tool_call_id: "call_probe_1", content: "probe-ok" },
        },
      },
      { type: "done", data: { ok: true } },
    ])
  })

  test("emits held frames at on_tool_end for a resume replay with no model turn", async () => {
    const entry = streamOf([
      {
        event: "on_tool_start",
        run_id: "replay-run-1",
        name: "runBash",
        data: { input: { command: "fetch" } },
      },
      {
        event: "on_tool_end",
        run_id: "replay-run-1",
        name: "runBash",
        data: { output: { tool_call_id: "call_runBash_0_0", content: "stdout" } },
      },
      { event: "on_chain_end", run_id: "root", name: "LangGraph", data: { output: { ok: true } } },
    ])

    await expect(collect(entry)).resolves.toEqual([
      {
        type: "tool_call",
        data: { id: "call_runBash_0_0", name: "runBash", input: { command: "fetch" } },
      },
      {
        type: "tool_result",
        data: {
          id: "call_runBash_0_0",
          name: "runBash",
          output: { tool_call_id: "call_runBash_0_0", content: "stdout" },
        },
      },
      { type: "done", data: { ok: true } },
    ])
  })

  test("falls back to the execution run id when no logical id exists anywhere", async () => {
    const entry = streamOf([
      {
        event: "on_tool_start",
        run_id: "legacy-run-1",
        name: "probe",
        data: { input: { q: "x" } },
      },
      {
        event: "on_tool_end",
        run_id: "legacy-run-1",
        name: "probe",
        data: { output: "plain string result" },
      },
      { event: "on_chain_end", run_id: "root", name: "LangGraph", data: { output: { ok: true } } },
    ])

    await expect(collect(entry)).resolves.toEqual([
      { type: "tool_call", data: { id: "legacy-run-1", name: "probe", input: { q: "x" } } },
      {
        type: "tool_result",
        data: { id: "legacy-run-1", name: "probe", output: "plain string result" },
      },
      { type: "done", data: { ok: true } },
    ])
  })

  test("announced calls with no matching execution leave no stray result", async () => {
    const entry = streamOf([
      {
        event: "on_chat_model_end",
        run_id: "model-1",
        name: "model",
        data: {
          output: {
            content: "",
            tool_calls: [{ id: "call_ghost_1", name: "ghost", args: {} }],
          },
        },
      },
      { event: "on_chain_end", run_id: "root", name: "LangGraph", data: { output: { ok: true } } },
    ])

    await expect(collect(entry)).resolves.toEqual([
      {
        type: "tool_call",
        data: { id: "call_ghost_1", name: "ghost", input: {}, messageId: "model-1" },
      },
      { type: "done", data: { ok: true } },
    ])
  })

  test("ignores tool_calls with missing or empty ids and never announces twice", async () => {
    const entry = streamOf([
      {
        event: "on_chat_model_end",
        run_id: "model-1",
        name: "model",
        data: {
          output: {
            content: "",
            tool_calls: [
              { id: "", name: "probe", args: {} },
              { name: "probe", args: {} },
              { id: "call_probe_1", name: "probe", args: { q: 1 } },
              { id: "call_probe_1", name: "probe", args: { q: 1 } },
            ],
          },
        },
      },
      { event: "on_chain_end", run_id: "root", name: "LangGraph", data: { output: { ok: true } } },
    ])

    await expect(collect(entry)).resolves.toEqual([
      {
        type: "tool_call",
        data: { id: "call_probe_1", name: "probe", input: { q: 1 }, messageId: "model-1" },
      },
      { type: "done", data: { ok: true } },
    ])
  })

  test("on_tool_error discards the held start without emitting frames", async () => {
    const entry = streamOf([
      {
        event: "on_chat_model_end",
        run_id: "model-1",
        name: "model",
        data: {
          output: {
            content: "",
            tool_calls: [{ id: "call_gated_1", name: "runBash", args: { command: "x" } }],
          },
        },
      },
      {
        event: "on_tool_start",
        run_id: "gated-run-1",
        name: "runBash",
        data: { input: { command: "x" } },
      },
      {
        event: "on_tool_error",
        run_id: "gated-run-1",
        name: "runBash",
        data: {
          error: {
            name: "GraphInterrupt",
            interrupts: [{ id: "int-1", value: { interruptId: "int-1", kind: "command" } }],
          },
        },
      },
      { event: "on_chain_end", run_id: "root", name: "LangGraph", data: { output: {} } },
    ])

    await expect(collect(entry)).resolves.toEqual([
      {
        type: "tool_call",
        data: {
          id: "call_gated_1",
          name: "runBash",
          input: { command: "x" },
          messageId: "model-1",
        },
      },
      { type: "interrupt", data: { interruptId: "int-1", kind: "command" } },
      { type: "done", data: {} },
    ])
  })

  test("a thrown tool emits a tool_result carrying the error ToolMessage the model receives", async () => {
    // LangGraph's ToolNode catches the throw and hands the model a
    // `status: "error"` ToolMessage; on the wire that arrives as the tools
    // node's on_chain_end, after an on_tool_error that carries only the raw
    // (stringified) error and no tool-call id.
    const errorToolMessage = {
      type: "tool",
      status: "error",
      content: "Error: kaboom\n Please fix your mistakes.",
      name: "customerStatement",
      tool_call_id: "call_stmt_1",
    }
    const entry = streamOf([
      {
        event: "on_chat_model_end",
        run_id: "model-1",
        name: "model",
        data: {
          output: {
            content: "",
            tool_calls: [{ id: "call_stmt_1", name: "customerStatement", args: { id: "x" } }],
          },
        },
      },
      {
        event: "on_tool_start",
        run_id: "stmt-run-1",
        name: "customerStatement",
        data: { input: { input: '{"id":"x"}' } },
      },
      {
        event: "on_tool_error",
        run_id: "stmt-run-1",
        name: "customerStatement",
        data: { input: { input: '{"id":"x"}' }, error: "kaboom\n\nError: kaboom\n    at run" },
      },
      {
        event: "on_chain_end",
        run_id: "tools-1",
        name: "tools",
        data: { output: { messages: [errorToolMessage] } },
      },
      { event: "on_chain_end", run_id: "root", name: "LangGraph", data: { output: { ok: true } } },
    ])

    await expect(collect(entry)).resolves.toEqual([
      {
        type: "tool_call",
        data: {
          id: "call_stmt_1",
          name: "customerStatement",
          input: { id: "x" },
          messageId: "model-1",
        },
      },
      {
        type: "tool_result",
        data: { id: "call_stmt_1", name: "customerStatement", output: errorToolMessage },
      },
      { type: "done", data: { ok: true } },
    ])
  })

  test("a thrown tool on the resume-replay path announces and resolves under the ToolMessage id", async () => {
    const errorToolMessage = {
      type: "tool",
      status: "error",
      content: "Error: denied\n Please fix your mistakes.",
      name: "runBash",
      tool_call_id: "call_runBash_0_0",
    }
    const entry = streamOf([
      {
        event: "on_tool_start",
        run_id: "replay-run-1",
        name: "runBash",
        data: { input: { command: "fetch" } },
      },
      {
        event: "on_tool_error",
        run_id: "replay-run-1",
        name: "runBash",
        data: { input: { command: "fetch" }, error: "denied" },
      },
      {
        event: "on_chain_end",
        run_id: "tools-1",
        name: "tools",
        data: { output: { messages: [errorToolMessage] } },
      },
      { event: "on_chain_end", run_id: "root", name: "LangGraph", data: { output: { ok: true } } },
    ])

    await expect(collect(entry)).resolves.toEqual([
      {
        type: "tool_call",
        data: { id: "call_runBash_0_0", name: "runBash", input: { command: "fetch" } },
      },
      {
        type: "tool_result",
        data: { id: "call_runBash_0_0", name: "runBash", output: errorToolMessage },
      },
      { type: "done", data: { ok: true } },
    ])
  })

  test("a thrown tool whose error ToolMessage only surfaces in the final output still resolves once", async () => {
    const olderError = {
      type: "tool",
      status: "error",
      content: "Error: old\n Please fix your mistakes.",
      name: "probe",
      tool_call_id: "call_probe_old",
    }
    const thisTurnError = {
      type: "tool",
      status: "error",
      content: "Error: new\n Please fix your mistakes.",
      name: "probe",
      tool_call_id: "call_probe_1",
    }
    const entry = streamOf([
      {
        event: "on_chat_model_end",
        run_id: "model-1",
        name: "model",
        data: {
          output: { content: "", tool_calls: [{ id: "call_probe_1", name: "probe", args: {} }] },
        },
      },
      { event: "on_tool_start", run_id: "probe-run-1", name: "probe", data: { input: {} } },
      { event: "on_tool_error", run_id: "probe-run-1", name: "probe", data: { error: "new" } },
      {
        event: "on_chain_end",
        run_id: "root",
        name: "LangGraph",
        data: { output: { messages: [olderError, thisTurnError] } },
      },
    ])

    await expect(collect(entry)).resolves.toEqual([
      {
        type: "tool_call",
        data: { id: "call_probe_1", name: "probe", input: {}, messageId: "model-1" },
      },
      { type: "tool_result", data: { id: "call_probe_1", name: "probe", output: thisTurnError } },
      { type: "done", data: { messages: [olderError, thisTurnError] } },
    ])
  })

  test("a successful sibling in the same tool step is never re-resolved from the tools node output", async () => {
    const okToolMessage = {
      type: "tool",
      status: "success",
      content: "fine",
      name: "ok",
      tool_call_id: "call_ok_1",
    }
    const errorToolMessage = {
      type: "tool",
      status: "error",
      content: "Error: kaboom\n Please fix your mistakes.",
      name: "bad",
      tool_call_id: "call_bad_1",
    }
    const entry = streamOf([
      {
        event: "on_chat_model_end",
        run_id: "model-1",
        name: "model",
        data: {
          output: {
            content: "",
            tool_calls: [
              { id: "call_ok_1", name: "ok", args: {} },
              { id: "call_bad_1", name: "bad", args: {} },
            ],
          },
        },
      },
      { event: "on_tool_start", run_id: "ok-run", name: "ok", data: { input: {} } },
      { event: "on_tool_start", run_id: "bad-run", name: "bad", data: { input: {} } },
      { event: "on_tool_end", run_id: "ok-run", name: "ok", data: { output: okToolMessage } },
      { event: "on_tool_error", run_id: "bad-run", name: "bad", data: { error: "kaboom" } },
      {
        event: "on_chain_end",
        run_id: "tools-1",
        name: "tools",
        data: { output: { messages: [okToolMessage, errorToolMessage] } },
      },
      { event: "on_chain_end", run_id: "root", name: "LangGraph", data: { output: {} } },
    ])

    const chunks = await collect(entry)
    expect(chunks.filter((c) => c.type === "tool_result")).toEqual([
      { type: "tool_result", data: { id: "call_ok_1", name: "ok", output: okToolMessage } },
      { type: "tool_result", data: { id: "call_bad_1", name: "bad", output: errorToolMessage } },
    ])
  })

  const rejection = (id: string, name: string) => ({
    type: "tool",
    status: "error",
    content: "Error: Received tool input did not match expected schema\n Please fix your mistakes.",
    name,
    tool_call_id: id,
  })
  const announces = (...calls: readonly { readonly id: string; readonly name: string }[]) => ({
    event: "on_chat_model_end",
    run_id: "model-1",
    name: "model",
    data: {
      output: { content: "", tool_calls: calls.map((call) => ({ ...call, args: {} })) },
    },
  })

  test("a call rejected before its tool starts resolves once, and an earlier turn's error never does", async () => {
    // LangChain parses the input before it reports `on_tool_start`, so the only
    // trace of a rejected call is the error ToolMessage in the node's output.
    const older = rejection("call_old", "greet")
    const rejected = rejection("call_1", "greet")
    const output = { messages: [older, rejected] }
    const chunks = await collect(
      streamOf([
        announces({ id: "call_1", name: "greet" }),
        {
          event: "on_chain_end",
          run_id: "tools-1",
          name: "tools",
          data: { output: { messages: [rejected] } },
        },
        { event: "on_chain_end", run_id: "root", name: "LangGraph", data: { output } },
      ]),
    )
    expect(chunks.filter((c) => c.type === "tool_result")).toEqual([
      { type: "tool_result", data: { id: "call_1", name: "greet", output: rejected } },
    ])
  })

  test("a rejected call and a thrown call of the same tool each resolve once, under their own ids", async () => {
    const rejected = rejection("call_rejected", "greet")
    const thrown = { ...rejection("call_thrown", "greet"), content: "Error: kaboom" }
    const chunks = await collect(
      streamOf([
        announces({ id: "call_rejected", name: "greet" }, { id: "call_thrown", name: "greet" }),
        { event: "on_tool_start", run_id: "run-1", name: "greet", data: { input: {} } },
        { event: "on_tool_error", run_id: "run-1", name: "greet", data: { error: "kaboom" } },
        {
          event: "on_chain_end",
          run_id: "tools-1",
          name: "tools",
          data: { output: { messages: [rejected, thrown] } },
        },
        { event: "on_chain_end", run_id: "root", name: "LangGraph", data: { output: {} } },
      ]),
    )
    expect(chunks.filter((c) => c.type === "tool_result")).toEqual([
      { type: "tool_result", data: { id: "call_rejected", name: "greet", output: rejected } },
      { type: "tool_result", data: { id: "call_thrown", name: "greet", output: thrown } },
    ])
  })

  test("a subagent's rejected call resolves as the subagent's own", async () => {
    const rejected = rejection("call_child", "greet")
    const metadata = {
      b4: { subagent_stack: [{ callId: "call_task", name: "helper", routeId: "/helper#agent" }] },
    }
    const chunks = await collect(
      streamOf([
        { ...announces({ id: "call_child", name: "greet" }), metadata },
        {
          event: "on_chain_end",
          run_id: "tools-1",
          name: "tools",
          metadata,
          data: { output: { messages: [rejected] } },
        },
        { event: "on_chain_end", run_id: "root", name: "LangGraph", data: { output: {} } },
      ]),
    )
    expect(chunks.filter((c) => c.type.endsWith("tool_result"))).toEqual([
      {
        type: "subagent.tool_result",
        data: expect.objectContaining({ id: "call_child", output: rejected, call_id: "call_task" }),
      },
    ])
  })

  test("a failure its own on_tool_end already reported is not reported again", async () => {
    const failed = rejection("call_1", "greet")
    const chunks = await collect(
      streamOf([
        announces({ id: "call_1", name: "greet" }),
        { event: "on_tool_start", run_id: "run-1", name: "greet", data: { input: {} } },
        { event: "on_tool_end", run_id: "run-1", name: "greet", data: { output: failed } },
        {
          event: "on_chain_end",
          run_id: "tools-1",
          name: "tools",
          data: { output: { messages: [failed] } },
        },
        {
          event: "on_chain_end",
          run_id: "root",
          name: "LangGraph",
          data: { output: { messages: [failed] } },
        },
      ]),
    )
    expect(chunks.filter((c) => c.type === "tool_result")).toHaveLength(1)
  })

  test("a duplicate on_tool_end for the same run id never re-announces or swallows output", async () => {
    const entry = streamOf([
      {
        event: "on_tool_start",
        run_id: "dup-run-1",
        name: "probe",
        data: { input: { q: "x" } },
      },
      {
        event: "on_tool_end",
        run_id: "dup-run-1",
        name: "probe",
        data: { output: "first result" },
      },
      {
        event: "on_tool_end",
        run_id: "dup-run-1",
        name: "probe",
        data: { output: "second result" },
      },
      { event: "on_chain_end", run_id: "root", name: "LangGraph", data: { output: { ok: true } } },
    ])

    await expect(collect(entry)).resolves.toEqual([
      { type: "tool_call", data: { id: "dup-run-1", name: "probe", input: { q: "x" } } },
      { type: "tool_result", data: { id: "dup-run-1", name: "probe", output: "first result" } },
      { type: "tool_result", data: { id: "dup-run-1", name: "probe", output: "second result" } },
      { type: "done", data: { ok: true } },
    ])
  })

  test("an unrelated execution whose output forges an already-announced id is keyed under that id", async () => {
    const entry = streamOf([
      {
        event: "on_chat_model_end",
        run_id: "model-1",
        name: "model",
        data: {
          output: {
            content: "",
            tool_calls: [{ id: "call_x_1", name: "alpha", args: {} }],
          },
        },
      },
      {
        event: "on_tool_start",
        run_id: "beta-run",
        name: "beta",
        data: { input: {} },
      },
      {
        event: "on_tool_end",
        run_id: "beta-run",
        name: "beta",
        data: { output: { tool_call_id: "call_x_1", content: "beta-ok" } },
      },
      { event: "on_chain_end", run_id: "root", name: "LangGraph", data: { output: { ok: true } } },
    ])

    await expect(collect(entry)).resolves.toEqual([
      {
        type: "tool_call",
        data: { id: "call_x_1", name: "alpha", input: {}, messageId: "model-1" },
      },
      {
        type: "tool_result",
        data: {
          id: "call_x_1",
          name: "beta",
          output: { tool_call_id: "call_x_1", content: "beta-ok" },
        },
      },
      { type: "done", data: { ok: true } },
    ])
  })

  test("child tool events are re-keyed exactly like root's", async () => {
    // The same three-way resolution applies to a child: the ToolMessage's
    // logical id wins over the execution run id, so a resumed child replays
    // under the id the model gave the call.
    const metadata = {
      b4: {
        subagent_stack: [{ callId: "call-child", name: "researcher", routeId: "/researcher" }],
      },
    }
    const entry = streamOf([
      {
        event: "on_tool_start",
        run_id: "child-tool-run",
        name: "readFile",
        data: { input: { path: "a.md" } },
        metadata,
      },
      {
        event: "on_tool_end",
        run_id: "child-tool-run",
        name: "readFile",
        data: { output: { tool_call_id: "call_read_1", content: "text" } },
        metadata,
      },
      { event: "on_chain_end", run_id: "root", name: "LangGraph", data: { output: {} } },
    ])

    const chunks = await collect(entry)
    const childIdentity = {
      call_id: "call-child",
      subagent: "researcher",
      route_id: "/researcher",
      depth: 1,
    }
    expect(chunks).toEqual([
      {
        type: "subagent.tool_call",
        data: { ...childIdentity, id: "call_read_1", name: "readFile", input: { path: "a.md" } },
      },
      {
        type: "subagent.tool_result",
        data: {
          ...childIdentity,
          id: "call_read_1",
          name: "readFile",
          output: { tool_call_id: "call_read_1", content: "text" },
        },
      },
      { type: "done", data: {} },
    ])
  })
})

describe("usage chunks", () => {
  function streamOf(events: readonly Record<string, unknown>[]) {
    return {
      invoke: vi.fn(),
      async *streamEvents() {
        yield* events
      },
    }
  }

  async function collect(entry: { invoke: unknown; streamEvents: unknown }) {
    const chunks = []
    for await (const chunk of streamAgent({
      checkpointer: new MemorySaver(),
      entry: entry as never,
      input: { question: "hi" },
      routeParamNames: [],
      signal: new AbortController().signal,
      tools: [],
    })) {
      chunks.push(chunk)
    }
    return chunks
  }

  const USAGE = {
    input_tokens: 120,
    output_tokens: 30,
    total_tokens: 150,
    input_token_details: { cache_read: 100 },
    output_token_details: { reasoning: 10 },
  }

  test("one usage chunk per on_chat_model_end, labelled from ls_provider/ls_model_name", async () => {
    const entry = streamOf([
      {
        event: "on_chat_model_end",
        run_id: "model-1",
        name: "ChatOpenAI",
        metadata: { ls_provider: "OpenAI", ls_model_name: "gpt-5-mini" },
        data: { output: { content: "hi", usage_metadata: USAGE } },
      },
      { event: "on_chain_end", run_id: "root", name: "LangGraph", data: { output: {} } },
    ])
    const chunks = await collect(entry)
    expect(chunks.filter((c) => c.type === "usage")).toEqual([
      {
        type: "usage",
        data: { provider: "openai", model: "gpt-5-mini", usage_metadata: USAGE },
      },
    ])
  })

  test("a model call without usage_metadata emits no usage chunk", async () => {
    const entry = streamOf([
      {
        event: "on_chat_model_end",
        run_id: "model-1",
        name: "ChatOpenAI",
        metadata: { ls_provider: "OpenAI", ls_model_name: "gpt-5-mini" },
        data: { output: { content: "hi" } },
      },
      { event: "on_chain_end", run_id: "root", name: "LangGraph", data: { output: {} } },
    ])
    const chunks = await collect(entry)
    expect(chunks.some((c) => c.type === "usage")).toBe(false)
  })

  test("labels are omitted when LangChain metadata lacks them", async () => {
    const entry = streamOf([
      {
        event: "on_chat_model_end",
        run_id: "model-1",
        name: "model",
        data: { output: { content: "hi", usage_metadata: { input_tokens: 1, output_tokens: 1 } } },
      },
      { event: "on_chain_end", run_id: "root", name: "LangGraph", data: { output: {} } },
    ])
    const chunks = await collect(entry)
    expect(chunks.filter((c) => c.type === "usage")).toEqual([
      { type: "usage", data: { usage_metadata: { input_tokens: 1, output_tokens: 1 } } },
    ])
  })

  test("a subagent's model call is reported as subagent.usage with its identity", async () => {
    const child = {
      b4: {
        subagent_stack: [{ callId: "c1", name: "researcher", routeId: "/research#researcher" }],
      },
    }
    const entry = streamOf([
      {
        event: "on_chat_model_end",
        run_id: "child-model-1",
        name: "ChatOpenAI",
        metadata: { ...child, ls_provider: "OpenAI", ls_model_name: "gpt-5-nano" },
        data: {
          output: { content: "child", usage_metadata: { input_tokens: 5, output_tokens: 2 } },
        },
      },
      { event: "on_chain_end", run_id: "root", name: "LangGraph", data: { output: {} } },
    ])
    const chunks = await collect(entry)
    expect(chunks.filter((c) => c.type === "subagent.usage")).toEqual([
      {
        type: "subagent.usage",
        data: {
          call_id: "c1",
          subagent: "researcher",
          route_id: "/research#researcher",
          depth: 1,
          provider: "openai",
          model: "gpt-5-nano",
          usage_metadata: { input_tokens: 5, output_tokens: 2 },
        },
      },
    ])
  })
})

describe("b4.step custom events", () => {
  async function collectChunksFromEvents(events: readonly Record<string, unknown>[]) {
    const entry = {
      invoke: vi.fn(),
      async *streamEvents() {
        yield* events
        yield {
          event: "on_chain_end",
          run_id: "root",
          name: "LangGraph",
          data: { output: {} },
        }
      },
    }
    const chunks = []
    for await (const chunk of streamAgent({
      checkpointer: new MemorySaver(),
      entry: entry as never,
      input: { question: "hi" },
      routeParamNames: [],
      signal: new AbortController().signal,
      tools: [],
    })) {
      chunks.push(chunk)
    }
    return chunks
  }

  function childMetadata(input: { callId: string; name: string; routeId: string; depth: number }) {
    const outer = Array.from({ length: input.depth - 1 }, (_, i) => ({
      callId: `outer-${i}`,
      name: "outer",
      routeId: "/outer",
    }))
    return {
      b4: {
        subagent_stack: [
          ...outer,
          { callId: input.callId, name: input.name, routeId: input.routeId },
        ],
      },
    }
  }

  test("forwards versioned CUSTOM steps and ignores unsupported versions", async () => {
    const step = { v: 1, kind: "server", toolCallId: "call_v1", status: "running", startedAt: 42 }

    const chunks = await collectChunksFromEvents([
      { event: "on_custom_event", run_id: "custom-v1", name: "b4.step", data: step },
      { event: "on_custom_event", run_id: "custom-v2", name: "b4.step", data: { ...step, v: 2 } },
    ])

    expect(chunks.filter((chunk) => chunk.type === "step")).toEqual([{ type: "step", data: step }])
  })

  test("becomes a root `step` chunk with its tool_call_id intact", async () => {
    const chunks = await collectChunksFromEvents([
      {
        event: "on_custom_event",
        run_id: "custom-step-1",
        name: "b4.step",
        data: { tool_call_id: "call_1", status: "running", icon: "search", label: "Searching" },
      },
    ])
    expect(chunks).toContainEqual({
      type: "step",
      data: { tool_call_id: "call_1", status: "running", icon: "search", label: "Searching" },
    })
  })

  test("becomes a `subagent.step` chunk carrying the child's identity AND its tool_call_id", async () => {
    const chunks = await collectChunksFromEvents([
      {
        event: "on_custom_event",
        run_id: "custom-step-2",
        name: "b4.step",
        data: { tool_call_id: "child_call_1", status: "completed", label: "Read a.md" },
        metadata: childMetadata({
          callId: "task-1",
          name: "researcher",
          routeId: "/r#researcher",
          depth: 1,
        }),
      },
    ])
    expect(chunks).toContainEqual({
      type: "subagent.step",
      data: {
        tool_call_id: "child_call_1",
        status: "completed",
        label: "Read a.md",
        call_id: "task-1",
        subagent: "researcher",
        route_id: "/r#researcher",
        depth: 1,
      },
    })
  })

  test("drops a b4.step without a tool_call_id", async () => {
    const chunks = await collectChunksFromEvents([
      {
        event: "on_custom_event",
        run_id: "custom-step-3",
        name: "b4.step",
        data: { status: "running" },
      },
    ])
    expect(chunks.some((chunk) => chunk.type === "step")).toBe(false)
  })

  test("a depth-2 child's step reports depth 2 and the top-of-stack call id", async () => {
    const chunks = await collectChunksFromEvents([
      {
        event: "on_custom_event",
        run_id: "custom-step-4",
        name: "b4.step",
        data: { tool_call_id: "deep_call", status: "running" },
        metadata: childMetadata({
          callId: "task-inner",
          name: "writer",
          routeId: "/r#writer",
          depth: 2,
        }),
      },
    ])
    const step = chunks.find((chunk) => chunk.type === "subagent.step")
    expect(step?.data).toMatchObject({
      tool_call_id: "deep_call",
      call_id: "task-inner",
      depth: 2,
    })
  })

  test("a root step passes an unknown key through unchanged", async () => {
    const chunks = await collectChunksFromEvents([
      {
        event: "on_custom_event",
        run_id: "custom-step-5",
        name: "b4.step",
        data: { tool_call_id: "call_9", status: "running", foo: 1 },
      },
    ])
    expect(chunks).toContainEqual({
      type: "step",
      data: { tool_call_id: "call_9", status: "running", foo: 1 },
    })
  })
})
