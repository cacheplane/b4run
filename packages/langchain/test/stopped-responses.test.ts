import { AIMessage, HumanMessage, ToolMessage } from "@langchain/core/messages"
import { expect, test } from "vitest"
import { restoreStoppedResponses } from "../src/agent-middleware.ts"

const user = (id: string) => new HumanMessage({ id, content: id })
const note = "[The user stopped this response. Do not resume it unless asked.]"

test("separates repeated Stops, including a Stop before any text, without mutating state", () => {
  const messages = [user("first"), user("second"), user("third")]
  const recovered = restoreStoppedResponses(
    messages,
    new Map([
      ["first", ""],
      ["second", "part"],
    ]),
  )
  expect(recovered.map((m) => m.content)).toEqual([
    "first",
    note,
    "second",
    `part\n${note}`,
    "third",
  ])
  expect(messages.map((m) => m.content)).toEqual(["first", "second", "third"])
})

test("leaves consecutive inputs, summarized-away anchors and committed replies alone", () => {
  const messages = [user("first"), user("second"), new AIMessage("answer"), user("third")]
  expect(
    restoreStoppedResponses(
      messages,
      new Map([
        ["gone", "old"],
        ["second", "part"],
      ]),
    ),
  ).toEqual(messages)
})

test("keeps the tool result paired with its call and recovers only prose", () => {
  const call = new AIMessage({ content: "", tool_calls: [{ name: "read", args: {}, id: "call" }] })
  const result = new ToolMessage({ id: "result", content: "ok", tool_call_id: "call" })
  const messages = [call, result, user("after")]
  const history = restoreStoppedResponses(messages, new Map([["result", "part"]]))
  expect(history).toEqual([
    call,
    result,
    expect.objectContaining({ content: `part\n${note}`, tool_calls: [] }),
    messages[2],
  ])
})
