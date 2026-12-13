import { expect, it } from "vitest"
import { renderFrame, renderSnapshot } from "../src/lib/threads/tail-render.ts"

const base = {
  status: "idle",
  generation: "g",
  throughSeq: 1,
  live: false,
  messages: [],
  activity: [],
  pending: [],
  complete: true,
  run: null,
}

it("renders media placeholders without base64 data", () => {
  const data = "A".repeat(4096)
  const lines = renderSnapshot({
    ...base,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: "look" },
          { type: "image", source: { type: "data", value: data, mimeType: "image/png" } },
          { type: "image", data, mimeType: "image/jpeg" },
          { type: "audio", base64: data },
        ],
      },
    ],
  }).join("\n")
  expect(lines).toContain('"text":"look"')
  expect(lines).toContain("[image image/png]")
  expect(lines).toContain("[image image/jpeg]")
  expect(lines).toContain("[audio]")
  expect(lines).not.toContain("AAAAAAAA")
})

it("prints committed messages once, without echoing grant tokens or resume input", () => {
  const output = renderSnapshot({
    ...base,
    live: true,
    status: "busy",
    run: { previousRunId: "r1", input: "private approval" },
    messages: [
      { role: "assistant", content: "hello" },
      { role: "user", content: "do it" },
    ],
    activity: [
      { type: "message", payload: { messageId: "m" } },
      { type: "plan", payload: { title: "work" } },
      { type: "subagent", payload: { name: "child" } },
    ],
    pending: [
      { data: { interruptId: "i1", payload: { tool: "effect" }, b4: { grant: "private grant" } } },
    ],
    complete: false,
  }).join("\n")
  expect(output).toContain("assistant: hello\nuser: do it")
  expect(output).toContain("[plan]")
  expect(output).toContain("[subagent]")
  expect(output).toContain("[interrupt] i1")
  expect(output).toContain("older activity")
  expect(output).not.toContain("private")
  expect(output).not.toContain("messageId")
})

it("preserves text, reasoning, tools, and uncertain outcomes", () => {
  expect(
    renderFrame("messages", {
      event: "content-block-delta",
      delta: { type: "text-delta", text: "tok" },
    }),
  ).toEqual(["tok"])
  expect(
    renderFrame("messages", {
      event: "content-block-delta",
      delta: { type: "reasoning-delta", reasoning: "think" },
    }),
  ).toEqual(["[reasoning] think"])
  expect(renderFrame("tools", { event: "tool-started", toolName: "ping", input: {} })).toEqual([
    "[tool_call] ping {}",
  ])
  expect(
    renderFrame("tools", { event: "tool-finished", toolName: "ping", output: "pong" }),
  ).toEqual(["[tool_result] ping pong"])
  expect(
    renderFrame("custom", {
      name: "b4.run",
      payload: {
        phase: "settled",
        status: "error",
        reason: "execution_lost",
        effectsUncertain: true,
      },
    }),
  ).toEqual(["[outcome] error execution_lost (effects uncertain)"])
})

it("does not flood the display with argument fragments", () => {
  expect(
    renderFrame("messages", {
      event: "content-block-delta",
      delta: { type: "tool-call-delta", args: "{" },
    }),
  ).toEqual([])
})
