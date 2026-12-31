import { readFileSync } from "node:fs"
import { join } from "node:path"
import { compile } from "@mdx-js/mdx"
import matter from "gray-matter"
import { describe, expect, it } from "vitest"
import { webContentRoot } from "../../../../../lib/content-root"
import capture from "./capture.json"
import {
  AFTER_CASES,
  AFTER_COPY,
  DIRECT_CASES,
  OPENING_AFTER_CASE,
  OPENING_DIRECT_CASE,
  OPENING_SCHEMA_CASE,
  SCHEMA_CASES,
  SCHEMA_COPY,
  type ShownEvent,
  UNWRAPPED_NOTE,
} from "./scenario"
import shown from "./shown.json"
import { type Capture, toShown } from "./to-shown"

interface MdxNode {
  readonly name?: string | null
  readonly children?: readonly MdxNode[]
}

const caseOf = <T extends { readonly id: string }>(cases: readonly T[], id: string): T => {
  const found = cases.find((candidate) => candidate.id === id)
  if (!found) throw new Error(`no case ${id}`)
  return found
}
const types = (events: readonly ShownEvent[]) =>
  events.map(({ type, count }) => (count > 1 ? `${type} ×${count}` : type))
/** What the client was sent of one type, joined, straight from the recording. */
const sent = (
  run: { readonly events: readonly { readonly event: { type: string; delta?: string } }[] },
  type: string,
) => run.events.flatMap(({ event }) => (event.type === type ? [event.delta ?? ""] : []))

describe("the recording", () => {
  it("is of the published 0.12.0 packages", () => {
    expect(capture.packages).toEqual({
      "@b4run/cli": "0.12.0",
      "@b4run/sdk": "0.12.0",
      "@b4run/langchain": "0.12.0",
      "@b4run/ag-ui": "0.12.0",
      "@b4run/testing": "0.12.0",
    })
  })

  it("reaches the figures as the part of it they show", () => {
    expect(shown).toEqual(toShown(capture as unknown as Capture))
  })

  it("has each tool result wrapped in a LangChain message, whose text is what the figures show", () => {
    const raw = capture.returnDirect.succeeds.events.flatMap(({ event }) =>
      "content" in event ? [event.content] : [],
    )
    expect(raw).toHaveLength(1)
    expect(JSON.parse(raw[0] ?? "")).toMatchObject({
      lc: 1,
      type: "constructor",
      id: ["langchain_core", "messages", "ToolMessage"],
      kwargs: { content: caseOf(DIRECT_CASES, "succeeds").turns[0]?.result },
    })
    expect(UNWRAPPED_NOTE).toContain("inside a serialized LangChain message")
  })
})

describe("whether the schema is applied", () => {
  const { agent, workflow, unsupportedProvider, notSent, sent: schema } = capture.schema

  it("opens on the workflow route's refusal, which reached no model", () => {
    expect(OPENING_SCHEMA_CASE).toBe("workflow")
    expect(caseOf(SCHEMA_CASES, "workflow")).toMatchObject({
      status: 422,
      outcome: "B4_E5402",
      message: workflow.body.error.message,
      requests: [],
    })
    expect(workflow.modelRequests).toEqual([])
  })

  it("carries the sent schema on every model request of the agent's run", () => {
    expect(agent.modelRequests).toHaveLength(2)
    for (const { response_format } of agent.modelRequests) {
      expect(response_format).toMatchObject({
        type: "json_schema",
        json_schema: { schema, strict: true },
      })
    }
    expect(caseOf(SCHEMA_CASES, "agent")).toMatchObject({
      status: 200,
      outcome: "RUN_FINISHED",
      message: '{"ui":["Summary","InvoiceTable"]}',
      requests: [
        { format: "response_format: json_schema", reply: "Calls lookupInvoice" },
        {
          format: "response_format: json_schema",
          reply: 'Answers {"ui":["Summary","InvoiceTable"]}',
        },
      ],
    })
  })

  it("refuses a provider without a schema mode, and adds no format when none is sent", () => {
    expect(unsupportedProvider.status).toBe(422)
    expect(unsupportedProvider.body.error).toMatchObject({
      code: "B4_E5402",
      details: { code: "response_schema_not_supported" },
    })
    expect(unsupportedProvider.modelRequests).toEqual([])
    for (const request of notSent.modelRequests)
      expect(request).not.toHaveProperty("response_format")
  })
})

describe("what the client receives from a checked run", () => {
  const { kept, replaced, rejected } = capture.after
  const BEFORE = [
    "RUN_STARTED",
    "TEXT_MESSAGE_START",
    "TEXT_MESSAGE_CONTENT ×3",
    "TOOL_CALL_START",
    "TOOL_CALL_ARGS",
    "TEXT_MESSAGE_END",
    "TOOL_CALL_END",
    "TOOL_CALL_RESULT",
  ]

  it.each(AFTER_CASES)(
    "$id has the text before the tool call, and no more, when the hook runs",
    ({ before }) => {
      expect(types(before)).toEqual(BEFORE)
      expect(before[2]?.detail).toBe("Let me look up that invoice.")
    },
  )

  it("opens on the rejection: an error, and none of the message", () => {
    expect(OPENING_AFTER_CASE).toBe("rejected")
    const shownCase = caseOf(AFTER_CASES, "rejected")
    expect(types(shownCase.after)).toEqual(["RUN_ERROR"])
    expect(shownCase.after[0]?.detail).toBe("middleware_rejected · You can't issue refunds.")
    expect(shownCase).toMatchObject({
      wrote: '{"ui":["RefundForm"]}',
      returned: 'reject(422, { error: "You can\'t issue refunds." })',
      shown: "You can't issue refunds.",
      kept: '{"ui":["RefundForm"]}',
    })
    expect(JSON.stringify(rejected.events)).not.toContain("RefundForm")
    expect(rejected.status).toBe(200)
  })

  it("shows the replacement whole, and the thread and the run's result keep the original", () => {
    const shownCase = caseOf(AFTER_CASES, "replaced")
    expect(types(shownCase.after)).toEqual([
      "TEXT_MESSAGE_START",
      "TEXT_MESSAGE_CONTENT",
      "TEXT_MESSAGE_END",
      "RUN_FINISHED",
    ])
    expect(shownCase).toMatchObject({
      wrote: '{"ui":["Summary","RefundForm"]}',
      returned: '{ finalMessage: \'{"ui":["Summary"]}\' }',
      shown: '{"ui":["Summary"]}',
      kept: '{"ui":["Summary","RefundForm"]}',
    })
    expect(replaced.savedLast).toContain("RefundForm")
    // The post warns about this: the last event still carries what the model wrote.
    const finished = replaced.events.at(-1)?.event
    expect(finished?.type).toBe("RUN_FINISHED")
    expect(JSON.stringify(finished)).toContain("RefundForm")
  })

  it("shows the model's own message when the hook returns nothing", () => {
    const shownCase = caseOf(AFTER_CASES, "kept")
    expect(types(shownCase.after)).toEqual([
      "TEXT_MESSAGE_START",
      "TEXT_MESSAGE_CONTENT ×3",
      "TEXT_MESSAGE_END",
      "RUN_FINISHED",
    ])
    expect(shownCase.returned).toBe(AFTER_COPY.nothing)
    expect(shownCase.shown).toBe(shownCase.wrote)
    expect(shownCase.kept).toBe(shownCase.wrote)
  })

  it("holds each text until it is known not to be final, where a run without the hook streams it", () => {
    const { withoutHook } = capture
    expect(sent(withoutHook, "TEXT_MESSAGE_CONTENT")).toEqual(sent(kept, "TEXT_MESSAGE_CONTENT"))
    const spread = ({ events }: Pick<typeof kept, "events">, from: number) => {
      const at = events
        .flatMap(({ event, ms }) => (event.type === "TEXT_MESSAGE_CONTENT" ? [ms] : []))
        .slice(from, from + 3)
      return (at.at(-1) ?? 0) - (at[0] ?? 0)
    }
    // The mock pauses 60ms between pieces.
    for (const from of [0, 3]) {
      expect(spread(withoutHook, from)).toBeGreaterThan(100)
      expect(spread(kept, from)).toBeLessThan(20)
    }
  })
})

describe("what ends a returnDirect run", () => {
  it("opens on the throw: the model is called again, with the error", () => {
    expect(OPENING_DIRECT_CASE).toBe("throws")
    const { turns, summary } = caseOf(DIRECT_CASES, "throws")
    expect(turns.map(({ ended }) => ended)).toEqual([false, true])
    expect(turns.map(({ result }) => result)).toEqual([
      "Error: invalid_ui: unknown components Graph\n Please fix your mistakes.",
      '{"rendered":true}',
    ])
    const { modelRequests } = capture.returnDirect.throws
    expect(modelRequests).toHaveLength(2)
    expect(modelRequests[1]?.lastMessage).toMatchObject({ role: "tool", content: turns[0]?.result })
    expect(summary).toMatch(/^2 model calls\./)
  })

  it("ends on the first result that succeeds, with an empty final message", () => {
    const { turns, summary } = caseOf(DIRECT_CASES, "succeeds")
    expect(turns.map(({ events }) => types(events))).toEqual([
      [
        "RUN_STARTED",
        "TOOL_CALL_START",
        "TOOL_CALL_ARGS ×2",
        "TOOL_CALL_END",
        "TOOL_CALL_RESULT",
        "RUN_FINISHED",
      ],
    ])
    expect(summary).toMatch(/^1 model call\./)
    for (const run of Object.values(capture.returnDirect)) {
      expect(run.afterCalls).toEqual([{ finalMessage: "" }])
    }
  })
})

describe("what the post says beyond the figures", () => {
  const { invalidArguments, proseElsewhere, proseHere } = capture.edges

  it("sends arguments that fail the schema back to the model, which ends the run on a good call", () => {
    expect(invalidArguments.modelRequests).toHaveLength(2)
    expect(invalidArguments.modelRequests[1]?.lastMessage).toMatchObject({ role: "tool" })
    expect(invalidArguments.savedLast).toBe('{"rendered":true}')
    expect(invalidArguments.events.at(-1)?.event.type).toBe("RUN_FINISHED")
  })

  it("lets prose through on another route, and fails on the route the hook parses", () => {
    expect(sent(proseElsewhere, "TEXT_MESSAGE_CONTENT").join("")).toBe("Hello there.")
    expect(proseElsewhere.events.at(-1)?.event.type).toBe("RUN_FINISHED")
    expect(sent(proseHere, "TEXT_MESSAGE_CONTENT")).toEqual([])
    expect(proseHere.events.at(-1)?.event.type).toBe("RUN_ERROR")
  })

  it("keeps a rejected message in the thread", () => {
    expect(capture.after.rejected.savedLast).toBe('{"ui":["RefundForm"]}')
  })
})

describe("the post", () => {
  const post = readFileSync(
    join(webContentRoot(), "blog/2026-09-23-b4-0-12-the-answer-the-user-sees.mdx"),
    "utf8",
  )

  it.each(["SchemaApplied", "AfterHook", "ReturnDirect"])(
    "uses %s once, inside a Figure",
    async (name) => {
      const parents: (string | null | undefined)[] = []
      const visit = (node: MdxNode) => {
        for (const child of node.children ?? []) {
          if (child.name === name) parents.push(node.name)
          visit(child)
        }
      }
      await compile(matter(post).content, {
        remarkPlugins: [() => (tree: unknown) => visit(tree as MdxNode)],
      })
      expect(parents).toEqual(["Figure"])
    },
  )

  it.each(Object.entries(capture.files))("shows %s exactly as it ran", (_path, source) => {
    expect(post).toContain(`\`\`\`ts\n${source}\`\`\``)
  })

  it.each([
    SCHEMA_COPY.field,
    "`422`",
    caseOf(SCHEMA_CASES, "workflow").outcome,
    "`RUN_ERROR`",
    "`RUN_FINISHED`",
    "`TOOL_CALL_RESULT`",
  ])("says %s", (words) => {
    expect(post).toContain(words)
  })
})
