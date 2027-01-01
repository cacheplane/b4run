import { AIMessage, HumanMessage } from "@langchain/core/messages"
import { MemorySaver, MessagesAnnotation, StateGraph } from "@langchain/langgraph"
import { expect, test, vi } from "vitest"
import { executeAgent } from "../src/agent-adapter.ts"
import {
  type FinalizeAnswer,
  finalizeAuthoredOutput,
  readAssistantMessage,
} from "../src/final-answer.ts"

const replace: FinalizeAnswer = async (_text, authored) => ({
  id: authored?.id ?? "new",
  text: "changed",
})

test.each([
  ["a LangChain message", new AIMessage({ id: "a", content: "x" }), "a"],
  ["its serialized form", new AIMessage({ id: "a", content: "x" }).toJSON(), "a"],
  ["a role record", { role: "assistant", id: "a", content: "x" }, "a"],
  ["a typed record", { type: "ai", id: "a", content: [{ type: "text", text: "x" }] }, "a"],
  ["a pair", ["ai", "x"], "new"],
])("replaces the text of %s, keeping its id", async (_name, answer, id) => {
  const earlier = { role: "assistant", content: "x" }
  const output = await finalizeAuthoredOutput({ messages: [earlier, answer], other: 1 }, replace)
  const { messages, other } = output as { messages: unknown[]; other: number }
  expect([messages[0], messages.length, other]).toEqual([earlier, 2, 1])
  const read = readAssistantMessage(messages[1])
  expect([read?.id, read?.text]).toEqual([id, "changed"])
})

test("adds an answer after another message, and leaves output without messages alone", async () => {
  const user = new HumanMessage("x")
  const added = (await finalizeAuthoredOutput({ messages: [user] }, replace)) as {
    messages: unknown[]
  }
  expect(added.messages[0]).toBe(user)
  expect(readAssistantMessage(added.messages[1])?.text).toBe("changed")
  const ask = vi.fn(replace)
  for (const output of ["text", null, { answer: "x" }])
    expect(await finalizeAuthoredOutput(output, ask)).toBe(output)
  expect(ask).not.toHaveBeenCalled()
})

test("asks about an authored graph's answer only when it saves no state of its own", async () => {
  const graph = new StateGraph(MessagesAnnotation)
    .addNode("answer", () => ({ messages: [new AIMessage("original")] }))
    .addEdge("__start__", "answer")
    .addEdge("answer", "__end__")
  const run = async (entry: unknown) => {
    const output = await executeAgent({
      checkpointer: new MemorySaver(),
      entry,
      finalizeAnswer: replace,
      input: { messages: [{ role: "user", content: "hi" }] },
      routeParamNames: [],
      signal: new AbortController().signal,
      threadId: "t",
      tools: [],
    })
    return (output as { messages: AIMessage[] }).messages.at(-1)?.text
  }
  expect(await run(graph.compile())).toBe("changed")
  const saver = new MemorySaver()
  expect(await run(graph.compile({ checkpointer: saver }))).toBe("original")
  const bound = graph.compile().withConfig({ configurable: { __pregel_checkpointer: saver } })
  expect(await run(bound)).toBe("original")
})
