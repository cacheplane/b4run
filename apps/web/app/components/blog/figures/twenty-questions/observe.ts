import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import type * as Testing from "@b4run/testing"

/*
 * The 20 questions post's orders agent, and the runs its figures show.
 * capture.mts records them and scenario.test.ts runs them again, both with this
 * workspace's packages. A local mock stands in for the model provider.
 */

/** The model the app is written with, and the bigger one it is switched to. */
export const MODELS = ["gpt-5.4-mini", "gpt-5.4"] as const

interface AppOptions {
  readonly model?: string
  /** `retry.maxAttempts`, when the route sets one. */
  readonly maxAttempts?: number
  /** Gives the app a `workspace/` folder, which is where large results go. */
  readonly workspace?: boolean
  /** `toolOutput.noOffloadTools`, when the config sets it. */
  readonly noOffloadTools?: readonly string[]
}

const ROUTE = `import { agent } from "@b4run/sdk"

export default agent({
  model: "${MODELS[0]}",
  systemPrompt: "You help the support team with customer orders. Keep your answers short.",
  tools: { approve: [{ tool: "refundOrder", allowAlways: false }] },
})
`

const TOOLS = {
  /** 600 orders, written out in code so that every run returns the same ones. */
  listOrders: `/** List every order a customer has placed. */
export default async (input: { readonly customer: string }) =>
  Array.from({ length: 600 }, (_, index) => ({
    orderId: String(1001 + index),
    customer: input.customer,
    status: index % 40 === 0 ? "returned" : "delivered",
    totalUsd: 20 + (index % 9) * 7,
  }))
`,
  lookupOrder: `/** Look up one order by its id. */
export default async (input: { readonly orderId: string }) => ({
  orderId: input.orderId,
  status: "delivered",
  totalUsd: 48,
})
`,
  refundOrder: `/** Refund an order in full. */
export default async (input: { readonly orderId: string }) => ({
  orderId: input.orderId,
  refunded: true,
})
`,
}

/** The app's files. Every option changes one line of one of them. */
export function filesOf({ model, maxAttempts, workspace, noOffloadTools }: AppOptions) {
  const route = ROUTE.replace(MODELS[0], model ?? MODELS[0]).replace(
    "\n})\n",
    maxAttempts === undefined ? "\n})\n" : `\n  retry: { maxAttempts: ${maxAttempts} },\n})\n`,
  )
  const toolOutput = noOffloadTools
    ? `\n  toolOutput: { noOffloadTools: ${JSON.stringify(noOffloadTools)} },\n`
    : ""
  return {
    "package.json": JSON.stringify({ private: true, type: "module" }),
    "b4.config.ts": `import { config } from "@b4run/cli"\n\nexport default config({${toolOutput}})\n`,
    "src/app/orders/index.ts": route,
    ...Object.fromEntries(
      Object.entries(TOOLS).map(([name, source]) => [`src/app/orders/tools/${name}.ts`, source]),
    ),
    ...(workspace ? { "workspace/README.md": "The orders agent's files.\n" } : {}),
  }
}

export function writeApp(appRoot: string, options: AppOptions) {
  for (const [path, content] of Object.entries(filesOf(options))) {
    mkdirSync(dirname(join(appRoot, path)), { recursive: true })
    writeFileSync(join(appRoot, path), content)
  }
}

type TestingPackage = Pick<
  typeof Testing,
  "createAgentHarness" | "createAgentProtocolInjector" | "script"
>

/** What the app sent the model: the body of one recorded request. */
interface ModelRequest {
  readonly model: string
  readonly messages: readonly { readonly role: string; readonly content: string }[]
  readonly tools: readonly { readonly function: { readonly name: string } }[]
}

interface Exchange {
  readonly at: number
  readonly status: number
  readonly request: ModelRequest
}

/** Every request the mock was sent, as sent, and the status it answered with. */
async function exchangesWith(baseUrl: string): Promise<Exchange[]> {
  const journal = (await (await fetch(new URL("/__aimock/journal", baseUrl))).json()) as {
    readonly timestamp: number
    readonly body: ModelRequest & { readonly _endpointType?: string }
    readonly response: { readonly status: number }
  }[]
  return journal.map(({ timestamp, body, response }) => {
    // The mock's own note about the endpoint, not something the app sent.
    const { _endpointType, ...request } = body
    return { at: timestamp, status: response.status, request }
  })
}

const AGENT = "/orders#agent"

/** One scripted refund, as far as it gets, on one model. */
async function refund(testing: TestingPackage, appRoot: string) {
  const input = "Refund order 1042"
  const harness = await testing.createAgentHarness({ appRoot, route: AGENT })
  try {
    const run = await harness.run({
      input,
      fixtures: testing
        .script()
        .user(input)
        .callsTool("lookupOrder", { orderId: "1042" })
        .callsTool("refundOrder", { orderId: "1042" })
        .replies("Order 1042 is refunded."),
    })
    return {
      requests: (await exchangesWith(harness.baseUrl)).map(({ request }) => request),
      returned: run.toolResults.map(({ name }) => name),
      waiting: run.interrupts.map(({ kind, detail }) => ({ kind, detail })),
      finalMessage: run.finalMessage,
    }
  } finally {
    await harness.close()
  }
}

/**
 * The text of every model request made while it is on. The mock's journal drops
 * bodies over 64 KB and adds a note of its own to the rest, so sizes are taken
 * from what was sent.
 */
function sentTo(isModel: (url: string) => boolean) {
  const { fetch } = globalThis
  const bodies: string[] = []
  globalThis.fetch = (input, init) => {
    const url = input instanceof Request ? input.url : String(input)
    if (isModel(url)) {
      if (typeof init?.body !== "string") throw new Error("Expected a request with a text body")
      bodies.push(init.body)
    }
    return fetch(input, init)
  }
  return {
    bodies,
    stop: () => {
      globalThis.fetch = fetch
    },
  }
}

/** One turn that lists 600 orders and then makes a second tool call. */
async function longList(
  testing: TestingPackage,
  appRoot: string,
  second: { readonly tool: string; readonly args: Record<string, unknown> },
) {
  const input = "List Ada's orders, then check order 1042."
  // On before the app builds its model client, which keeps the fetch it finds.
  const sent = sentTo((url) => url.endsWith("/chat/completions"))
  const harness = await testing.createAgentHarness({ appRoot, route: AGENT })
  try {
    const run = await harness.run({
      input,
      fixtures: testing
        .script()
        .user(input)
        .callsTool("listOrders", { customer: "Ada" }, { id: "list" })
        .callsTool(second.tool, second.args, { id: "second" })
        .replies("Order 1042 was delivered."),
    })
    const requests = sent.bodies.map((body) => JSON.parse(body) as ModelRequest)
    return {
      finalMessage: run.finalMessage,
      requests: requests.map(({ messages }, index) => ({
        chars: sent.bodies[index]?.length ?? 0,
        messages: messages.map(({ role, content }) => ({ role, chars: content.length })),
      })),
      /** The result of `listOrders`, as the model got it. */
      result: requests[1]?.messages.at(-1)?.content ?? "",
    }
  } finally {
    sent.stop()
    await harness.close()
  }
}

interface ChatEvent {
  readonly type: string
  readonly message?: string
  readonly toolCallName?: string
  readonly delta?: string
  readonly outcome?: { readonly type: string }
}

const QUESTION = "Where is order 1042?"

/**
 * One turn over AG-UI, as a chat client gets it. The mock answers the second
 * model call, the one that follows the tool, with `failures` 500s.
 */
async function outage(testing: TestingPackage, appRoot: string, failures: number) {
  const afterTool = { userMessage: QUESTION, hasToolResult: true }
  const fixtures = [
    {
      match: { userMessage: QUESTION, hasToolResult: false },
      response: {
        toolCalls: [{ id: "lookup", name: "lookupOrder", arguments: { orderId: "1042" } }],
      },
    },
    ...Array.from({ length: failures }, (_, sequenceIndex) => ({
      match: { ...afterTool, sequenceIndex },
      response: { error: { message: "The server had an error" }, status: 500 },
    })),
    { match: afterTool, response: { content: "Order 1042 was delivered." } },
    // The mock answers errors too; the harness's types only cover answers.
  ] as unknown as Testing.FixtureSet
  const harness = await testing.createAgentHarness({ appRoot, route: AGENT, fixtures })
  const server = await testing.createAgentProtocolInjector({ appRoot })
  try {
    const response = await server.inject({
      method: "POST",
      url: `/agui/${encodeURIComponent(AGENT)}`,
      headers: { accept: "text/event-stream" },
      payload: {
        threadId: "7d3b2c1a-0000-4000-8000-000000000001",
        runId: "7d3b2c1a-0000-4000-8000-000000000002",
        state: {},
        messages: [{ id: "question", role: "user", content: QUESTION }],
        tools: [],
        context: [],
        forwardedProps: {},
      },
    })
    const events = response.body
      .split("\n")
      .filter((line) => line.startsWith("data: "))
      .map((line) => JSON.parse(line.slice("data: ".length)) as ChatEvent)
    const exchanges = await exchangesWith(harness.baseUrl)
    return {
      /** What the same code does every time. */
      seen: {
        statuses: exchanges.map(({ status }) => status),
        http: response.statusCode,
        events: events.map(({ type, message, toolCallName, delta, outcome }) => ({
          type,
          ...(message === undefined ? {} : { message }),
          ...(toolCallName === undefined ? {} : { toolCallName }),
          ...(delta === undefined ? {} : { delta }),
          ...(outcome === undefined ? {} : { outcome: outcome.type }),
        })),
      },
      /** Milliseconds from one request to the next. LangChain adds a random factor. */
      waits: exchanges.slice(1).map(({ at }, index) => at - (exchanges[index]?.at ?? at)),
    }
  } finally {
    await server.close()
    await harness.close()
  }
}

/** Every run the figures show. `waits` differs from run to run; the rest doesn't. */
export async function observe(testing: TestingPackage, newApp: () => string) {
  const appWith = (options: AppOptions) => {
    const app = newApp()
    writeApp(app, options)
    return app
  }
  const [model, bigger] = MODELS
  const lookup = { tool: "lookupOrder", args: { orderId: "1042" } }
  const offloading = { workspace: true }

  const models = {
    [model]: await refund(testing, appWith({ model })),
    [bigger]: await refund(testing, appWith({ model: bigger })),
  }
  const list = {
    inline: await longList(
      testing,
      appWith({ ...offloading, noOffloadTools: ["listOrders"] }),
      lookup,
    ),
    offloaded: await longList(testing, appWith(offloading), lookup),
    readBack: await longList(testing, appWith(offloading), {
      tool: "readFile",
      args: { path: "tool-outputs/listOrders-list.txt" },
    }),
  }
  const outages = {
    once: await outage(testing, appWith({ maxAttempts: 1 }), 1),
    recovered: await outage(testing, appWith({ maxAttempts: 3 }), 1),
    down: await outage(testing, appWith({ maxAttempts: 3 }), 9),
  }
  const unset = await outage(testing, appWith({}), 9)
  return {
    observed: {
      models,
      list,
      outages: {
        once: outages.once.seen,
        recovered: outages.recovered.seen,
        down: outages.down.seen,
        /** The same outage on a route with no `retry`. */
        unset: unset.seen,
      },
    },
    waits: {
      once: outages.once.waits,
      recovered: outages.recovered.waits,
      down: outages.down.waits,
    },
  }
}

export type Recording = Awaited<ReturnType<typeof observe>>
