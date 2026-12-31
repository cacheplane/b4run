/*
 * Records what the 0.9 to 0.12 post's figures show, from the published packages.
 *
 *   pnpm --dir apps/web exec tsx app/components/blog/figures/release-0-12/capture.mts
 *
 * Installs the pinned versions from npm into a temporary folder, writes the
 * post's own code there as an app, generates its tool schemas with `b4 typegen`,
 * and serves it with the published runtime. Every run goes through
 * `POST /agui/:routeId`, as a client's would. The model is a local mock that
 * plays a script, so nothing here calls a provider. It writes capture.json, the
 * whole record, and shown.json, the part of it the figures read.
 */
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { type Capture, toShown } from "./to-shown"

const VERSION = "0.12.0"
const PACKAGES = ["@b4run/cli", "@b4run/sdk", "@b4run/langchain", "@b4run/ag-ui", "@b4run/testing"]
const CAPTURE = fileURLToPath(new URL("./capture.json", import.meta.url))
const SHOWN = fileURLToPath(new URL("./shown.json", import.meta.url))
const REPO_ROOT = fileURLToPath(new URL("../../../../../../../", import.meta.url))

/** The files the post shows, exactly as it shows them; scenario.test.ts compares the two. */
const POST_FILES = {
  "src/middleware.ts": `// src/middleware.ts
import { allow, defineMiddleware, reject } from "@b4run/sdk"
import { loadSession } from "./session.js"

export default defineMiddleware({
  async handle(req) {
    const session = await loadSession(req.headers.authorization)
    if (!session) return reject(401)
    return allow({ canRefund: session.canRefund })
  },
  async after({ routeId, context, finalMessage }) {
    // Only this route answers in JSON, and a run can end without a message.
    if (routeId !== "/assistant" || finalMessage === "") return
    if (context?.canRefund) return
    const { ui } = JSON.parse(finalMessage) as { ui: string[] }
    const visible = ui.filter((name) => name !== "RefundForm")
    if (visible.length === ui.length) return
    if (visible.length === 0) return reject(422, { error: "You can't issue refunds." })
    return { finalMessage: JSON.stringify({ ui: visible }) }
  },
})
`,
  "src/app/dashboard/tools/render.ts": `// src/app/dashboard/tools/render.ts
export const returnDirect = true

const COMPONENTS = new Set(["Table", "Chart", "Summary"])

/** Show the composed answer to the user. Call exactly once, last. */
export default async (input: { readonly ui: readonly string[] }) => {
  const unknown = input.ui.filter((name) => !COMPONENTS.has(name))
  if (unknown.length > 0) throw new Error(\`invalid_ui: unknown components \${unknown.join(", ")}\`)
  return { rendered: true }
}
`,
}

/** The rest of the app: what the post describes in words. */
const APP_FILES = {
  "package.json": JSON.stringify({ private: true, type: "module" }),
  "tsconfig.json": JSON.stringify({
    compilerOptions: {
      module: "nodenext",
      moduleResolution: "nodenext",
      noEmit: true,
      skipLibCheck: true,
      strict: true,
      target: "es2023",
      types: ["node"],
    },
    include: ["src", "b4.config.ts"],
  }),
  "b4.config.ts": "export default {}\n",
  "src/session.ts": `export async function loadSession(authorization: string | undefined) {
  return authorization === "Bearer viewer" ? { canRefund: false } : undefined
}
`,
  "src/app/assistant/index.ts": `import { agent } from "@b4run/sdk"

export default agent({
  model: "gpt-5.4-mini",
  systemPrompt: "Answer questions about invoices with UI components.",
})
`,
  "src/app/assistant/tools/lookupInvoice.ts": `/** Look up one invoice by its number. */
export default async (input: { readonly id: string }) => {
  return { id: input.id, status: "overdue", total: 420 }
}
`,
  "src/app/dashboard/index.ts": `import { agent } from "@b4run/sdk"

export default agent({
  model: "gpt-5.4-mini",
  systemPrompt: "Answer by calling render.",
})
`,
  "src/app/report/index.ts": `export const workflow = async () => ({ ui: ["Summary"] })
`,
  // Only to record that a provider without a schema mode is refused.
  "src/app/other-provider/index.ts": `import { agent } from "@b4run/sdk"

export default agent({ model: "gemini-2.5-flash", systemPrompt: "Answer with UI components." })
`,
}

/** What Hashbrown's client sends: the shape the final message must have. */
const RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    ui: {
      type: "array",
      items: { type: "string", enum: ["Summary", "InvoiceTable", "RefundForm"] },
    },
  },
  required: ["ui"],
  additionalProperties: false,
}

interface AgUiEvent {
  readonly type: string
  readonly [key: string]: unknown
}
/** Where a run is, for its events to be marked with as the client reads them. */
interface HookLog {
  phase: "before after()" | "after() running" | "after() answered"
  calls: { readonly finalMessage: string; readonly returned: unknown }[]
}

const folder = realpathSync(mkdtempSync(join(tmpdir(), "b4-blog-capture-")))
const write = (path: string, content: string) => {
  const file = join(folder, path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content)
}
try {
  for (const [path, content] of Object.entries({ ...APP_FILES, ...POST_FILES }))
    write(path, content)
  execFileSync(
    "npm",
    [
      "install",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      "--save-exact",
      ...PACKAGES.map((name) => `${name}@${VERSION}`),
      "typescript@5.9.3",
      "vitest@4", // @b4run/testing imports it
      "@types/node@24",
    ],
    { cwd: folder, stdio: "inherit" },
  )
  const bin = (name: string, ...args: string[]) =>
    execFileSync(join(folder, "node_modules/.bin", name), args, { cwd: folder, stdio: "inherit" })
  bin("b4", "typegen")
  bin("tsc")

  const { resolve } = createRequire(join(folder, "package.json"))
  const load = (specifier: string) => import(pathToFileURL(resolve(specifier)).href)
  const packages = Object.fromEntries(
    PACKAGES.map((name) => {
      const manifest = readFileSync(join(folder, "node_modules", name, "package.json"), "utf8")
      const { version } = JSON.parse(manifest) as { version: string }
      if (version !== VERSION) throw new Error(`Installed ${name}@${version}, not ${VERSION}`)
      return [name, version]
    }),
  )

  // The post's middleware runs unchanged, behind a wrapper that notes when `after`
  // starts and what it returned. The wrapper waits a moment before it asks, so a
  // client that was going to receive something without the hook has received it.
  const log: HookLog = { phase: "before after()", calls: [] }
  ;(globalThis as { b4BlogHookLog?: HookLog }).b4BlogHookLog = log
  write("src/post-middleware.ts", POST_FILES["src/middleware.ts"])
  write(
    "src/middleware.ts",
    `import post from "./post-middleware.js"

const log = (globalThis as any).b4BlogHookLog

export default {
  handle: post.handle,
  async after(run: any) {
    log.phase = "after() running"
    await new Promise((resolve) => setTimeout(resolve, 250))
    const returned = await (post as any).after(run)
    log.calls.push({ finalMessage: run.finalMessage, returned })
    log.phase = "after() answered"
    return returned
  },
}
`,
  )

  const { LLMock } = await load("@copilotkit/aimock")
  const { script } = await load("@b4run/testing")
  const { createRuntimeFetchHandler } = await load("@b4run/cli/runtime")

  // The mock streams a few characters at a time, with a pause between, as a model does.
  const mock = new LLMock({ port: 0, chunkSize: 12, latency: 60 })
  await mock.start()
  process.env.OPENAI_BASE_URL = `${mock.url}/v1`
  process.env.OPENAI_API_KEY = "not-a-key"
  let runtime = await createRuntimeFetchHandler({ appRoot: folder })

  let runs = 0
  async function run(assistant: string, question: string, extra: object = {}) {
    runs += 1
    log.phase = "before after()"
    log.calls = []
    const before = mock.getRequests().length
    const started = Date.now()
    const response: Response = await runtime.fetch(
      new Request(`http://localhost/agui/${encodeURIComponent(assistant)}`, {
        method: "POST",
        headers: {
          accept: "text/event-stream",
          authorization: "Bearer viewer",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          threadId: `thread-${runs}`,
          runId: `run-${runs}`,
          state: {},
          tools: [],
          context: [],
          forwardedProps: {},
          messages: [{ id: "m1", role: "user", content: question }],
          ...extra,
        }),
      }),
    )
    const events: { event: AgUiEvent; phase: string; ms: number }[] = []
    let body = ""
    if (!response.body) throw new Error("no response body")
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      body += chunk
      const frames = body.split("\n\n")
      if (!response.ok || frames.length < 2) continue
      body = frames.pop() ?? ""
      for (const frame of frames) {
        const data = frame.split("\n").find((line) => line.startsWith("data: "))
        if (data) {
          const ms = Date.now() - started
          events.push({ event: JSON.parse(data.slice(6)), phase: log.phase, ms })
        }
      }
    }
    const modelRequests = (
      mock.getRequests().slice(before) as {
        body: { response_format?: unknown; messages: { role: string; content: unknown }[] }
        response: { fixture: { response: unknown } }
      }[]
    ).map(({ body: { response_format, messages }, response: { fixture } }) => ({
      ...(response_format !== undefined ? { response_format } : {}),
      lastMessage: messages.at(-1),
      reply: fixture.response,
    }))
    // The last message the thread keeps, which is not always the one the client was shown.
    const state: Response = await runtime.fetch(
      new Request(`http://localhost/threads/thread-${runs}/state`),
    )
    const { values } = (await state.json()) as {
      values?: { messages?: { kwargs: { content: unknown } }[] }
    }
    return {
      question,
      status: response.status,
      ...(response.ok ? { events } : { body: JSON.parse(body) }),
      afterCalls: log.calls,
      modelRequests,
      savedLast: values?.messages?.at(-1)?.kwargs.content ?? null,
    }
  }
  const plays = (fixtures: { build(): unknown }) => mock.addFixturesFromJSON(fixtures.build())
  const withSchema = { hashbrown: { ui: true, responseSchema: RESPONSE_SCHEMA } }

  // Figure 1: the same schema, sent to an agent, a workflow and an agent whose
  // provider has no schema mode; then a run that sends none.
  const answer = '{"ui":["Summary","InvoiceTable"]}'
  plays(script().user("Is invoice 7 paid?").callsTool("lookupInvoice", { id: "7" }).replies(answer))
  const schema = {
    sent: RESPONSE_SCHEMA,
    agent: await run("/assistant#agent", "Is invoice 7 paid?", withSchema),
    workflow: await run("/report#workflow", "Is invoice 7 paid?", withSchema),
    unsupportedProvider: await run("/other-provider#agent", "Is invoice 7 paid?", withSchema),
    notSent: await run("/assistant#agent", "Is invoice 7 paid?"),
  }

  // Figure 2: one hook and one user. Only the model's answer differs. The mock says
  // something before it calls the tool, which `script()` has no word for.
  const asks = async (question: string, ui: readonly string[]) => {
    const [call, reply] = script()
      .user(question)
      .callsTool("lookupInvoice", { id: "7" })
      .replies(JSON.stringify({ ui }))
      .build()
    call.response.content = "Let me look up that invoice."
    mock.addFixturesFromJSON([call, reply])
    return run("/assistant#agent", question, withSchema)
  }
  const after = {
    kept: await asks("Show me invoice 7", ["Summary", "InvoiceTable"]),
    replaced: await asks("What can I do with invoice 7?", ["Summary", "RefundForm"]),
    rejected: await asks("Refund invoice 7", ["RefundForm"]),
  }

  // Figure 3: a returnDirect tool that succeeds, and one that throws first.
  plays(
    script()
      .user("Chart my invoices")
      .callsTool("render", { ui: ["Chart"] }),
  )
  plays(
    script()
      .user("Graph my invoices")
      .callsTool("render", { ui: ["Graph"] })
      .callsTool("render", { ui: ["Chart"] }),
  )
  const returnDirect = {
    succeeds: await run("/dashboard#agent", "Chart my invoices"),
    throws: await run("/dashboard#agent", "Graph my invoices"),
  }

  // Not in a figure, but the post says so: a call whose arguments fail the tool's
  // schema goes back to the model, a prose answer on another route passes the hook,
  // and one on the hook's own route ends the run, because the hook parses JSON.
  plays(
    script()
      .user("Plot my invoices")
      .callsTool("render", { ui: 5 })
      .callsTool("render", { ui: ["Chart"] }),
  )
  plays(script().user("Say hello").replies("Hello there."))
  const edges = {
    invalidArguments: await run("/dashboard#agent", "Plot my invoices"),
    proseElsewhere: await run("/dashboard#agent", "Say hello"),
    proseHere: await run("/assistant#agent", "Say hello"),
  }
  await runtime.close()

  // The first of Figure 2's runs again, in the same app without a middleware file,
  // to compare when the client receives each piece of text.
  rmSync(join(folder, "src/middleware.ts"))
  runtime = await createRuntimeFetchHandler({ appRoot: folder })
  const withoutHook = await run("/assistant#agent", "Show me invoice 7", withSchema)
  await runtime.close()
  await mock.stop()

  const record = { packages, files: POST_FILES, schema, after, withoutHook, returnDirect, edges }
  // A tool error can carry a stack trace; keep this machine's paths out of the file.
  const recorded = JSON.stringify(record).replaceAll(folder, "/app")
  writeFileSync(CAPTURE, recorded)
  writeFileSync(SHOWN, JSON.stringify(toShown(JSON.parse(recorded) as Capture)))
  execFileSync(
    "pnpm",
    [
      "exec",
      "biome",
      "format",
      "--write",
      "--config-path",
      "packages/config-biome/biome.json",
      CAPTURE,
      SHOWN,
    ],
    { cwd: REPO_ROOT, stdio: "inherit" },
  )
} finally {
  rmSync(folder, { recursive: true, force: true })
}
