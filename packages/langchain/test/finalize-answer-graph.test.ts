/**
 * Real-graph pins for `finalizeAnswer`: what it returns is the first thing any
 * checkpoint sees, so the model's own answer is in no saved state, no pending
 * write and no later model call.
 */

import { agent } from "@b4run/sdk"
import { BaseChatModel } from "@langchain/core/language_models/chat_models"
import { AIMessage, type BaseMessage, isAIMessage } from "@langchain/core/messages"
import type { ChatResult } from "@langchain/core/outputs"
import { MemorySaver } from "@langchain/langgraph"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { __resetMaterializedAgentsForTests, executeAgent } from "../src/agent-adapter.ts"
import type { FinalizeAnswer } from "../src/agent-middleware.ts"

let script: AIMessage[] = []
let seenByModel: BaseMessage[][] = []

class ScriptedChatModel extends BaseChatModel {
  constructor(_options: Record<string, unknown>) {
    super({})
  }
  _llmType(): string {
    return "scripted-fake"
  }
  async _generate(messages: BaseMessage[]): Promise<ChatResult> {
    seenByModel.push(messages)
    const message = script.shift()
    if (!message) throw new Error("ScriptedChatModel ran out of canned responses")
    return { generations: [{ text: "", message }] }
  }
  // biome-ignore lint/suspicious/noExplicitAny: bindTools signature in the BaseChatModel hierarchy is loose
  bindTools(_tools: any): any {
    return this
  }
}

beforeEach(() => {
  vi.doMock("@langchain/openai", () => ({ ChatOpenAI: ScriptedChatModel }))
})
afterEach(() => {
  vi.doUnmock("@langchain/openai")
  __resetMaterializedAgentsForTests()
  script = []
  seenByModel = []
})

const show = {
  name: "show",
  description: "Show the answer.",
  schema: { type: "object", properties: {} },
  returnDirect: true,
  run: async () => "shown",
}
const callsShow = () =>
  new AIMessage({
    content: "",
    tool_calls: [{ id: "c1", name: "show", args: {}, type: "tool_call" }],
  })

async function turn(checkpointer: MemorySaver, finalizeAnswer?: FinalizeAnswer) {
  const output = await executeAgent({
    checkpointer,
    entry: agent({ model: "gpt-5.4-mini", systemPrompt: "Answer." }),
    input: { messages: [{ role: "user", content: "go" }] },
    routeParamNames: [],
    signal: new AbortController().signal,
    threadId: "t",
    tools: [show],
    ...(finalizeAnswer ? { finalizeAnswer } : {}),
  })
  return (output as { messages: BaseMessage[] }).messages
}

/** Everything the saver holds, with its serialized bytes decoded. */
const saved = (saver: MemorySaver) =>
  JSON.stringify([saver.storage, saver.writes], (_key, value) =>
    value instanceof Uint8Array ? new TextDecoder().decode(value) : value,
  )

test("saves only the new text, under a new id", async () => {
  const original = new AIMessage({
    id: "msg_provider",
    content: [
      { type: "reasoning", reasoning: "SECRET reasoning" },
      { type: "text", text: "the " },
      { type: "text", text: "SECRET" },
    ],
    additional_kwargs: { parsed: "SECRET" },
    response_metadata: { output: "SECRET" },
  })
  // The class's default generics type this field as `undefined`.
  Object.assign(original, {
    usage_metadata: { input_tokens: 1, output_tokens: 2, total_tokens: 3 },
  })
  script = [original, new AIMessage("second")]
  const saver = new MemorySaver()
  const asked: string[] = []
  const messages = await turn(saver, async (text) => {
    asked.push(text)
    return { id: "msg_saved", text: "clean" }
  })
  expect(asked).toEqual(["the SECRET"])
  const answer = messages.at(-1) as AIMessage
  expect(answer.content).toBe("clean")
  expect(answer.id).toBe("msg_saved")
  expect(answer.usage_metadata).toMatchObject({ total_tokens: 3 })
  expect(saved(saver)).toContain("clean")
  expect(saved(saver)).not.toContain("SECRET")

  await turn(saver)
  expect(seenByModel[1]?.map(({ content }) => content)).toEqual(["Answer.", "go", "clean", "go"])
})

test("leaves the message alone when there is nothing to change", async () => {
  const message = new AIMessage({ id: "msg_provider", content: "fine" })
  script = [message]
  expect((await turn(new MemorySaver(), async () => undefined)).at(-1)).toMatchObject({
    id: "msg_provider",
    content: "fine",
  })
})

test("leaves a suppressed answer out of later model calls", async () => {
  script = [new AIMessage("SECRET"), new AIMessage("second")]
  const saver = new MemorySaver()
  expect((await turn(saver, async () => ({ id: "msg_saved", text: "" }))).at(-1)?.content).toBe("")
  await turn(saver)
  expect(seenByModel[1]?.some(isAIMessage)).toBe(false)
})

test("asks once after a returnDirect tool, and saves what it adds", async () => {
  script = [callsShow()]
  const asked: string[] = []
  const messages = await turn(new MemorySaver(), async (text) => {
    asked.push(text)
    return { id: "msg_saved", text: "added" }
  })
  expect(asked).toEqual([""])
  expect(messages.map((message) => message.getType())).toEqual(["human", "ai", "tool", "ai"])
  expect(messages.at(-1)?.content).toBe("added")

  script = [callsShow()]
  expect((await turn(new MemorySaver(), async () => undefined)).at(-1)?.getType()).toBe("tool")
})
