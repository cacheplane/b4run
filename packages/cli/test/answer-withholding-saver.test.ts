import { graphAdapter } from "@b4run/langgraph"
import { AIMessage, type BaseMessage, HumanMessage } from "@langchain/core/messages"
import { MemorySaver, MessagesAnnotation, Send, StateGraph } from "@langchain/langgraph"
import { expect, it } from "vitest"
import { AnswerWithholdingSaver } from "../src/lib/runtime/answer-withholding-saver.ts"

/** Real graphs over LangGraph's own saver, which stands in for the thread. */

const config = (saver: MemorySaver | AnswerWithholdingSaver) => ({
  durability: "sync" as const,
  configurable: { thread_id: "t", checkpoint_ns: "", __pregel_checkpointer: saver },
})
const saved = (saver: MemorySaver) =>
  JSON.stringify([saver.storage, saver.writes], (_key, value) =>
    value instanceof Uint8Array ? new TextDecoder().decode(value) : value,
  )
const texts = (messages: readonly BaseMessage[]) => messages.map(({ text }) => text)

/** Two parallel branches get the draft through `Send`, then one node answers. */
const fanOut = new StateGraph(MessagesAnnotation)
  .addNode("draft", () => ({ messages: [new AIMessage("SECRET")] }))
  .addNode("check", () => ({}))
  .addNode("answer", (state) => ({ messages: [new AIMessage(state.messages.at(-1)?.text ?? "")] }))
  .addEdge("__start__", "draft")
  .addConditionalEdges("draft", ({ messages }) => [
    new Send("check", { messages, copies: new Map([["first", messages.at(-1)]]) }),
    new Send("check", { messages }),
  ])
  .addEdge("check", "answer")
  .addEdge("answer", "__end__")
  .compile()

async function history(saver: MemorySaver) {
  const steps = []
  for await (const { values, next, metadata, tasks } of fanOut.getStateHistory(config(saver)))
    steps.push({
      texts: texts(values.messages ?? []),
      next,
      step: metadata?.step,
      tasks: tasks.length,
    })
  return steps
}

it("saves the same history as no hook at all when the answer is kept", async () => {
  const input = { messages: [new HumanMessage("hi")] }
  const plain = new MemorySaver()
  await fanOut.invoke(input, config(plain))

  const inner = new MemorySaver()
  const saver = new AnswerWithholdingSaver(inner, "t")
  await fanOut.invoke(input, config(saver))
  // The question is saved as it runs. The answer is readable only through this saver.
  expect(saved(inner)).toContain("hi")
  expect(saved(inner)).not.toContain("SECRET")
  expect(texts((await fanOut.getState(config(saver))).values.messages)).toEqual([
    "hi",
    "SECRET",
    "SECRET",
  ])
  const before = []
  for await (const step of fanOut.getStateHistory(config(saver))) before.push(step)
  await saver.settle(async () => undefined)
  expect(await history(inner)).toEqual(await history(plain))
  expect(before).toHaveLength((await history(plain)).length)
})

it("changes the answer in every save that carries it, and no other message", async () => {
  const inner = new MemorySaver()
  const saver = new AnswerWithholdingSaver(inner, "t")
  await fanOut.invoke({ messages: [new HumanMessage("hi")] }, config(saver))
  const asked: unknown[] = []
  await saver.settle(async (text, authored) => {
    asked.push([text, typeof authored?.id])
    return { id: authored?.id ?? "new", text: "ok" }
  })
  expect(asked).toEqual([["SECRET", "string"]])
  const { messages } = (await fanOut.getState(config(inner))).values
  // The draft is an earlier message with an id of its own, so it stays.
  expect(texts(messages)).toEqual(["hi", "SECRET", "ok"])
  expect(new Set(messages.map(({ id }: BaseMessage) => id)).size).toBe(3)
})

const single = (fail: boolean) =>
  new StateGraph(MessagesAnnotation)
    .addNode("answer", () => ({ messages: [new AIMessage("SECRET")] }))
    .addNode("fan", () => {
      if (fail) throw new Error("node failed")
      return {}
    })
    .addEdge("__start__", "answer")
    .addConditionalEdges("answer", ({ messages }) => [
      new Send("fan", { messages, copies: new Map([["first", messages.at(-1)]]) }),
    ])
    .addEdge("fan", "__end__")
    .compile()

it("leaves no copy in a node's output, a Send or a Map", async () => {
  const inner = new MemorySaver()
  const saver = new AnswerWithholdingSaver(inner, "t")
  const graph = single(false)
  await graph.invoke({ messages: [new HumanMessage("hi")] }, config(saver))
  await saver.settle(async (_text, authored) => ({ id: authored?.id ?? "new", text: "replaced" }))
  expect(saved(inner)).toContain("replaced")
  expect(saved(inner)).not.toContain("SECRET")
})

it("empties undecided answers after a failure, keeps earlier ones, and then refuses saves", async () => {
  const inner = new MemorySaver()
  await single(false).invoke({ messages: [new HumanMessage("first")] }, config(inner))
  const before = texts((await single(false).getState(config(inner))).values.messages)
  expect(before).toEqual(["first", "SECRET"])

  const saver = new AnswerWithholdingSaver(inner, "t")
  const graph = single(true)
  await expect(
    graph.invoke({ messages: [new HumanMessage("second")] }, config(saver)),
  ).rejects.toThrow("node failed")
  await saver.abandon()
  const state = await graph.getState(config(inner))
  expect(texts(state.values.messages)).toEqual(["first", "SECRET", "second", ""])
  expect(state.next).toEqual(["fan"])
  await expect(saver.putWrites(config(saver), [["messages", "late"]], "task")).rejects.toThrow(
    "Generation changed",
  )
})

it("empties an undecided answer when the run is stopped", async () => {
  const stop = new AbortController()
  const graph = new StateGraph(MessagesAnnotation)
    .addNode("answer", () => {
      stop.abort()
      return { messages: [new AIMessage("SECRET")] }
    })
    .addNode("after", () => ({}))
    .addEdge("__start__", "answer")
    .addEdge("answer", "after")
    .addEdge("after", "__end__")
    .compile()
  const inner = new MemorySaver()
  const saver = new AnswerWithholdingSaver(inner, "t")
  await expect(
    graphAdapter.execute(
      graph,
      { messages: [new HumanMessage("hi")] },
      { ...config(saver), signal: new AbortController().signal, stopSignal: stop.signal },
    ),
  ).rejects.toMatchObject({ name: "CooperativeStopError" })
  await saver.abandon()
  const state = await graph.getState(config(inner))
  expect(texts(state.values.messages)).toEqual(["hi", ""])
  expect(saved(inner)).not.toContain("SECRET")
})
