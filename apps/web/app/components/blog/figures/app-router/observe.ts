import { randomUUID } from "node:crypto"
import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { createRuntimeRegistry, streamResolvedRoute } from "@b4run/cli/runtime"
import type * as Testing from "@b4run/testing"

/*
 * The post's support route: its files, the order they are added in, and what the
 * model is sent for it. capture.mts records this and scenario.test.ts runs it
 * again, both with this workspace's packages.
 */

const ROUTE = "src/app/support"

const INDEX = `import { agent } from "@b4run/sdk"

export default agent({
  model: "gpt-5.4-mini",
  systemPrompt: "You help customers with their orders. Keep your answers short.",
})
`

const LOOKUP_ORDER = `const orders = new Map([
  ["1042", { status: "delivered", deliveredOn: "2026-12-02" }],
  ["1043", { status: "in transit", deliveredOn: null }],
])

/** Look up an order's status by its id. */
export default async (input: { readonly orderId: string }) =>
  orders.get(input.orderId) ?? { status: "not found", deliveredOn: null }
`

const PLAN = `- [ ] Look up the order
- [ ] Check which policy applies
- [ ] Write the reply
`

const SKILL = `---
description: Use for refunds, exchanges and damaged items.
---

1. Check the delivery date.
2. Ask for a photo if the item arrived damaged.
3. Never promise an amount. Say that a person will confirm it.
`

const RESEARCH = `import { agent } from "@b4run/sdk"

export default agent({
  model: "gpt-5.4-mini",
  description: "Finds the policy text that applies to a question.",
  systemPrompt: "Search the policy documents. Reply with the rule and its source.",
})
`

const SEARCH_DOCS = `const docs = [
  { source: "returns.md", text: "Damaged items can be returned within 60 days of delivery." },
  { source: "shipping.md", text: "Orders ship within two working days." },
]

/** Search the policy documents for a word. */
export default async (input: { readonly word: string }) =>
  docs.filter((doc) => doc.text.toLowerCase().includes(input.word.toLowerCase()))
`

/** A tool in `src/tools/`, which every route shares. */
const TODAY = `/** Today's date. */
export default async () => "2026-12-31"
`

/** The line the post adds to a child that has its own plan and skills. */
export const CHILD_ALLOWS = 'tools: { allow: ["writeTodos", "readSkill"] },'

/** A second skill beside the first. */
const SHIPPING_SKILL = `---
description: Use for late and lost parcels.
---

Ask for the order id first.
`

/**
 * The same route with a parameter, and a prompt that tries to use it. The
 * constraint answers the tool call with the tenant the runtime has, which shows
 * that the parameter arrived.
 */
const TENANT_INDEX = `import { agent } from "@b4run/sdk"

export default agent({
  model: "gpt-5.4-mini",
  systemPrompt: "You help customers of {tenant} with their orders.",
  tools: {
    constrain: { lookupOrder: (_args, { params }) => \`The tenant is \${params?.tenant}.\` },
  },
})
`

interface RouteFile {
  /** Relative to the route's folder. */
  readonly path: string
  readonly content: string
}

/** What each stage adds to the folder. Nothing already there is edited. */
export const STAGES: readonly { readonly id: string; readonly adds: readonly RouteFile[] }[] = [
  { id: "index", adds: [{ path: "index.ts", content: INDEX }] },
  { id: "tool", adds: [{ path: "tools/lookupOrder.ts", content: LOOKUP_ORDER }] },
  { id: "plan", adds: [{ path: "plan.md", content: PLAN }] },
  { id: "skill", adds: [{ path: "skills/refund-policy/SKILL.md", content: SKILL }] },
  {
    id: "subagent",
    adds: [
      { path: "subagents/research/index.ts", content: RESEARCH },
      { path: "subagents/research/tools/searchDocs.ts", content: SEARCH_DOCS },
    ],
  },
]

const QUESTION = "Order 1042 arrived damaged. Can I still return it?"
const TASK = "Find how long a customer has to return a damaged item."

/** What the app sent the model: the body of one recorded request. */
interface ModelRequest {
  readonly model: string
  readonly messages: readonly {
    readonly role: string
    readonly content: unknown
    readonly tool_calls?: readonly {
      readonly function: { readonly name: string; readonly arguments: string }
    }[]
  }[]
  readonly tools?: readonly {
    readonly function: {
      readonly name: string
      readonly description?: string
      readonly parameters?: { readonly properties?: Readonly<Record<string, unknown>> }
    }
  }[]
}

type TestingPackage = Pick<typeof Testing, "createAgentHarness" | "script">
type Script = ReturnType<TestingPackage["script"]>

/** The part of a request the recording keeps. */
interface RecordedRequest {
  readonly model: string
  readonly messages: readonly {
    readonly role: string
    readonly content: string
    readonly toolCalls?: readonly { readonly name: string; readonly arguments: string }[]
  }[]
  readonly tools: readonly {
    readonly name: string
    readonly description: string
    /** The properties of the input schema, as sent. */
    readonly input: Readonly<Record<string, unknown>>
  }[]
}

const recorded = ({ model, messages, tools }: ModelRequest): RecordedRequest => ({
  model,
  messages: messages.map(({ role, content, tool_calls }) => ({
    role,
    content: typeof content === "string" ? content : JSON.stringify(content),
    ...(tool_calls
      ? {
          toolCalls: tool_calls.map((call) => ({
            name: call.function.name,
            arguments: call.function.arguments,
          })),
        }
      : {}),
  })),
  tools: (tools ?? []).map((tool) => ({
    name: tool.function.name,
    description: tool.function.description ?? "",
    input: tool.function.parameters?.properties ?? {},
  })),
})

/** The mock keeps every request it was sent. */
async function requestsTo(baseUrl: string) {
  const journal = (await (await fetch(new URL("/__aimock/journal", baseUrl))).json()) as {
    readonly body: ModelRequest
  }[]
  return journal.map(({ body }) => recorded(body))
}

/** Every model request of one scripted turn of /support, in order. */
async function turn(
  { createAgentHarness }: TestingPackage,
  appRoot: string,
  fixtures: ReturnType<Script["build"]>,
) {
  const harness = await createAgentHarness({ appRoot, route: "/support#agent" })
  try {
    const run = await harness.run({ input: QUESTION, fixtures })
    const requests = await requestsTo(harness.baseUrl)
    // The post tells readers that a test can read the prompt here.
    if (run.systemPrompt !== requests[0]?.messages[0]?.content)
      throw new Error("run.systemPrompt is not the prompt that was sent")
    return { finalMessage: run.finalMessage, requests }
  } finally {
    await harness.close()
  }
}

/** The requests of a /support/[tenant] run that is given a tenant. */
async function tenantRun(testing: TestingPackage, appRoot: string) {
  writeRoute(appRoot, [
    { path: "[tenant]/index.ts", content: TENANT_INDEX },
    { path: "[tenant]/tools/lookupOrder.ts", content: LOOKUP_ORDER },
  ])
  // The harness can't pass a route parameter, so it supplies the mock, and the
  // route runs through the runtime function the harness itself calls.
  const route = "/support/[tenant]#agent"
  const fixtures = testing
    .script()
    .user(QUESTION)
    .callsTool("lookupOrder", { orderId: "1042" })
    .replies("Let me check that for you.")
    .build()
  const harness = await testing.createAgentHarness({ appRoot, route, fixtures })
  try {
    const found = (await createRuntimeRegistry(appRoot)).lookup(route)
    if (!found) throw new Error(`No route ${route}`)
    const { routeFile, routeId, routePath } = found
    const run = streamResolvedRoute({
      appRoot,
      input: { tenant: "acme", messages: [{ role: "user", content: QUESTION }] },
      routeFile,
      routeId,
      routePath,
      threadId: randomUUID(),
    })
    for await (const _event of run) {
      // Only what the mock was sent matters here.
    }
    return await requestsTo(harness.baseUrl)
  } finally {
    await harness.close()
  }
}

/** Adds files to the route, and the little an app needs around them. */
export function writeRoute(appRoot: string, files: readonly RouteFile[]) {
  const write = (path: string, content: string) => {
    mkdirSync(dirname(join(appRoot, path)), { recursive: true })
    writeFileSync(join(appRoot, path), content)
  }
  write("package.json", JSON.stringify({ private: true, type: "module" }))
  write("b4.config.ts", 'import { config } from "@b4run/cli"\n\nexport default config({})\n')
  for (const { path, content } of files) write(`${ROUTE}/${path}`, content)
}

/** The child's script, then the parent's: one delegation to `research`. */
const delegation = (script: TestingPackage["script"]) => [
  ...script()
    .user(TASK)
    .callsTool("searchDocs", { word: "damaged" })
    .replies("Damaged items can be returned within 60 days of delivery (returns.md).")
    .build(),
  ...script()
    .user(QUESTION)
    .callsTool("task", { subagent: "research", input: TASK })
    .replies("Yes. You have 60 days from delivery to return a damaged item.")
    .build(),
]

/** The first request at each stage, and every request of one delegation from the full folder. */
export async function observe(testing: TestingPackage, newApp: () => string) {
  const stages: { id: string; request: RecordedRequest }[] = []
  const files: RouteFile[] = []
  for (const { id, adds } of STAGES) {
    files.push(...adds)
    const app = newApp()
    writeRoute(app, files)
    const reply = testing.script().user(QUESTION).replies("Let me check that for you.").build()
    const { requests } = await turn(testing, app, reply)
    const [request, ...more] = requests
    if (!request || more.length > 0) throw new Error(`${id}: ${requests.length} requests, not 1`)
    stages.push({ id, request })
  }

  const skillsApp = newApp()
  writeRoute(skillsApp, [...files, { path: "skills/shipping/SKILL.md", content: SHIPPING_SKILL }])
  const secondSkill = (
    await turn(testing, skillsApp, testing.script().user(QUESTION).replies("Let me check.").build())
  ).requests[0]

  const app = newApp()
  writeRoute(app, files)
  const delegated = await turn(testing, app, delegation(testing.script))

  // The plan and the skill in use: what the later requests carry.
  const usedApp = newApp()
  writeRoute(usedApp, files)
  const todos = [
    { content: "Look up the order", status: "completed" },
    { content: "Write the reply", status: "in_progress" },
  ]
  const used = await turn(
    testing,
    usedApp,
    testing
      .script()
      .user(QUESTION)
      .callsTool("writeTodos", { todos })
      .callsTool("readSkill", { name: "refund-policy" })
      .replies("Please send a photo of the damage.")
      .build(),
  )

  // The child's first request, with more in its own folder or in the shared one.
  const childWith = async (extra: readonly RouteFile[]) => {
    const childApp = newApp()
    writeRoute(childApp, [...files, ...extra])
    const { requests } = await turn(testing, childApp, delegation(testing.script))
    return requests[1]
  }
  const planAndSkill = [
    { path: "subagents/research/plan.md", content: PLAN },
    { path: "subagents/research/skills/refund-policy/SKILL.md", content: SKILL },
  ]
  const allowing = RESEARCH.replace("\n})", `\n  ${CHILD_ALLOWS}\n})`)
  const child = {
    planAndSkill: await childWith(planAndSkill),
    planAndSkillAllowed: await childWith([
      ...planAndSkill,
      { path: "subagents/research/index.ts", content: allowing },
    ]),
    sharedTool: await childWith([{ path: "../../tools/today.ts", content: TODAY }]),
  }
  const tenant = await tenantRun(testing, newApp())
  return { question: QUESTION, task: TASK, stages, secondSkill, delegated, used, child, tenant }
}

export type Observed = Awaited<ReturnType<typeof observe>>
