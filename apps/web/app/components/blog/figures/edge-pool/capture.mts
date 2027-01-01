/*
 * Records what the edge post's figures show, from the workspace packages.
 *
 *   pnpm --dir apps/web exec tsx app/components/blog/figures/edge-pool/capture.mts
 *
 * Needs built packages (`pnpm build`), the workerd binary that the CLI's own
 * Wrangler installs, and a Postgres behind Neon's WebSocket proxy
 * (github.com/neondatabase/wsproxy), both already running:
 *
 *   EDGE_POOL_PG     a URL the proxy can reach, without a database name
 *   EDGE_POOL_ADMIN  the same server, as a URL this script can reach
 *   EDGE_POOL_PROXY  the proxy, as host:port
 *
 * It builds a one-route app with the `hono` target in a temporary folder and
 * serves it with `wrangler dev --local`, as the repository's workerd test does.
 * The model is a local mock; no provider is called.
 *
 * Four runs, each with its own isolate and its own database:
 *
 *   module   four requests, with one pool kept at module scope (MODULE_EDITS),
 *            then six more to see whether it recovers
 *   request  the same four, with the generated file's pool per request
 *   stream   one slow streamed answer, as generated
 *   early    the same answer, closing the pool when the handler returns (EARLY_EDITS)
 *
 * The first two carry the same log lines in stores.mjs (WATCH_POOL), which say
 * whose connection each request was handed. The last two run a copy of the built
 * CLI with a log line at each place the runtime looks at before it closes the
 * pool (WATCH_LIFETIME).
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process"
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { stripVTControlCharacters } from "node:util"
import { type Aimock, createAimock } from "@b4run/testing"
import pg from "pg"
import { toShown } from "./to-shown"

const REPO_ROOT = fileURLToPath(new URL("../../../../../../../", import.meta.url))
const CAPTURE = fileURLToPath(new URL("./capture.json", import.meta.url))
const SHOWN = fileURLToPath(new URL("./shown.json", import.meta.url))
const CLI = join(REPO_ROOT, "packages/cli")
const WRANGLER = join(CLI, "node_modules/.bin/wrangler")

const TURNS = [
  { says: "Hello from request one", reply: "Hello, request one." },
  { says: "Hello from request two", reply: "Hello, request two." },
  { says: "Hello from request three", reply: "Hello, request three." },
  { says: "Hello from request four", reply: "Hello, request four." },
] as const

/** What the module run is sent after those four, to see whether it recovers. */
const LATER_TURNS = ["five", "six", "seven", "eight", "nine", "ten"].map((number) => ({
  says: `Hello from request ${number}`,
  reply: `Hello, request ${number}.`,
}))

const SLOW_TURN = {
  says: "Answer slowly",
  reply: "A pool has to outlive the answer that is still using it.",
} as const

interface Edit {
  readonly from: string
  readonly to: string
}

/**
 * A pool at module scope, kept instead of closed. Four edits: a variable for it,
 * the line that fills it, and the two places that would have closed it.
 */
const MODULE_EDITS: readonly Edit[] = [
  { from: "const migrated = new Set()", to: "const migrated = new Set()\nlet pool" },
  {
    from: "  const pool = createNeonPool(databaseUrl, selection.wsProxy)",
    to: "  pool ??= createNeonPool(databaseUrl, selection.wsProxy)",
  },
  {
    from: "try { await runAdmission.close() } finally { await pool.end() }",
    to: "await runAdmission.close()",
  },
  { from: "    void pool.end().catch(() => {})\n", to: "" },
]

/** What a handler that tidies up after itself would do: close the pool, then return. */
const EARLY_EDITS = {
  stores: [
    {
      from: "      permissionsStore: createPostgresPermissionsStore(naming),",
      to: "      pool,\n      permissionsStore: createPostgresPermissionsStore(naming),",
    },
  ],
  app: [
    {
      from: "  return createRequestStores(env)",
      to: "  const stores = await createRequestStores(env)\n  pools.set(request, stores.pool)\n  return stores",
    },
    {
      from: "const requestStores = (request) => {",
      to: "const requestStores = async (request) => {",
    },
    {
      from: "const envByRequest = new WeakMap()",
      to: "const envByRequest = new WeakMap()\nconst pools = new WeakMap()",
    },
    {
      from: "  return handler.fetch(request)",
      to: "  const response = await handler.fetch(request)\n  await pools.get(request)?.end()\n  return response",
    },
  ],
} satisfies Readonly<Record<string, readonly Edit[]>>

const PREFIX = "[edge-pool] "

/** Says when a request opens a connection, and who opened each one it is handed. */
const WATCH_POOL: readonly Edit[] = [
  {
    from: "export async function createRequestStores(env) {",
    to: "let currentRequest = 0\nexport async function createRequestStores(env) {\n  currentRequest++",
  },
  {
    from: "  pool.Client = B4PgClient\n",
    to: `  pool.Client = B4PgClient
  pool.on("connect", (client) => {
    client.openedBy = currentRequest
    console.log("${PREFIX}" + JSON.stringify({ opened: currentRequest }))
  })
  pool.on("acquire", (client) => {
    console.log("${PREFIX}" + JSON.stringify({ handed: client.openedBy }))
  })
`,
  },
]

const mark = (event: string, detail = '""') =>
  `console.log("${PREFIX}" + JSON.stringify({ at: Date.now(), event: "${event}", detail: ${detail} }));`

/** Log lines around the code in runtime-fetch-core that gates disposal. */
const WATCH_LIFETIME: readonly Edit[] = [
  { from: "lifetime.pendingRuns++;", to: `lifetime.pendingRuns++; ${mark("run started")}` },
  { from: "lifetime.pendingRuns--;", to: `lifetime.pendingRuns--; ${mark("run settled")}` },
  {
    from: "transferredToStream = true;",
    to: `transferredToStream = true; ${mark("handler returned")}`,
  },
  {
    from: "controller.enqueue(next.value);",
    to: `${mark("chunk sent", "new TextDecoder().decode(next.value)")} controller.enqueue(next.value);`,
  },
  {
    from: "lifetime.bodySettled = true;",
    to: `lifetime.bodySettled = true; if (lifetime.shutdownController) { ${mark("body finished")} }`,
  },
]
const WATCH_USE: readonly Edit[] = [
  {
    from: "  pool.Client = B4PgClient\n",
    to: `  pool.Client = B4PgClient\n  pool.on("acquire", () => { ${mark("pool used")} })\n`,
  },
  {
    from: "try { await runAdmission.close() } finally { await pool.end() }",
    to: `try { await runAdmission.close() } finally { await pool.end(); ${mark("pool closed")} }`,
  },
]

const WATCH_EARLY: readonly Edit[] = [
  {
    from: "  await pools.get(request)?.end()\n",
    to: `  await pools.get(request)?.end()\n  if (pools.has(request)) ${mark("pool closed")}\n`,
  },
]

/** Replaces each `from`, which has to be there exactly once. */
function edit(file: string, edits: readonly Edit[]) {
  let source = readFileSync(file, "utf8")
  for (const { from, to } of edits) {
    if (source.split(from).length !== 2) throw new Error(`${file} does not have ${from} once`)
    source = source.replace(from, () => to)
  }
  writeFileSync(file, source)
}

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

async function freePort() {
  return await new Promise<number>((done, fail) => {
    const server = createServer().once("error", fail)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      server.close(() =>
        address && typeof address === "object" ? done(address.port) : fail(new Error("no port")),
      )
    })
  })
}

const cleanup: (() => Promise<void> | void)[] = []

interface Database {
  /** Makes an empty database and returns its URL, as the worker sees it. */
  readonly create: (name: string) => Promise<string>
  readonly proxy: string
  readonly version: string
}

async function connectDatabase(): Promise<Database> {
  const { EDGE_POOL_PG: url, EDGE_POOL_PROXY: proxy, EDGE_POOL_ADMIN: admin } = process.env
  if (!url || !proxy || !admin)
    throw new Error("Set EDGE_POOL_PG, EDGE_POOL_ADMIN and EDGE_POOL_PROXY")
  const query = async (sql: string) => {
    const client = new pg.Client({ connectionString: `${admin}/postgres` })
    await client.connect()
    try {
      return (await client.query(sql)).rows
    } finally {
      await client.end()
    }
  }
  return {
    create: async (name) => {
      await query(`CREATE DATABASE ${name}`)
      cleanup.push(async () => {
        await query(`DROP DATABASE ${name} WITH (FORCE)`)
      })
      return `${url}/${name}`
    },
    proxy,
    version: String((await query("SHOW server_version"))[0]?.server_version),
  }
}

const LINKS: Readonly<Record<string, string>> = {
  "@b4run/cli": CLI,
  "@b4run/postgres-storage": join(REPO_ROOT, "packages/postgres-storage"),
  "@b4run/sdk": join(REPO_ROOT, "packages/sdk"),
  "@langchain/openai": join(REPO_ROOT, "packages/langchain/node_modules/@langchain/openai"),
  "@neondatabase/serverless": join(CLI, "node_modules/@neondatabase/serverless"),
  hono: join(CLI, "node_modules/hono"),
}

const versionOf = (folder: string): string =>
  JSON.parse(readFileSync(join(folder, "package.json"), "utf8")).version

/** A one-route app, built by the workspace CLI with the `hono` target. */
function buildApp(folder: string) {
  const files = {
    "b4.config.ts": 'export default { build: { targets: ["hono"] } }\n',
    "package.json": JSON.stringify({
      name: "edge-pool-app",
      private: true,
      type: "module",
      dependencies: Object.fromEntries(Object.keys(LINKS).map((name) => [name, "*"])),
    }),
    "src/app/chat/index.ts": `import { agent } from "@b4run/sdk"

export default agent({
  model: "gpt-5.4-mini",
  systemPrompt: "Answer questions.",
})
`,
  }
  for (const [path, source] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true })
    writeFileSync(join(folder, path), source)
  }
  for (const [name, target] of Object.entries(LINKS)) {
    const link = join(folder, "node_modules", name)
    mkdirSync(dirname(link), { recursive: true })
    symlinkSync(target, link, "dir")
  }
  execFileSync(process.execPath, [join(CLI, "bin/b4.js"), "build", "--clean"], {
    cwd: folder,
    stdio: "inherit",
  })
}

/** Serves the app in workerd. `/healthz` opens no pool, so the first turn is request one. */
async function serve(folder: string, bindings: Readonly<Record<string, string>>) {
  writeFileSync(
    join(folder, ".dev.vars"),
    Object.entries(bindings)
      .map(([name, value]) => `${name}=${value}\n`)
      .join(""),
  )
  const port = await freePort()
  let output = ""
  const child: ChildProcess = spawn(
    WRANGLER,
    ["dev", "--local", "--ip", "127.0.0.1", "--port", String(port)],
    {
      cwd: folder,
      env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" },
      stdio: ["ignore", "pipe", "pipe"],
    },
  )
  for (const stream of [child.stdout, child.stderr])
    stream?.on("data", (chunk: unknown) => {
      output += stripVTControlCharacters(String(chunk))
    })
  const stop = () =>
    new Promise<void>((done) => {
      if (child.exitCode !== null || child.signalCode !== null) return done()
      child.once("exit", () => done())
      child.kill("SIGTERM")
      setTimeout(() => child.kill("SIGKILL"), 5_000).unref()
    })
  cleanup.push(stop)
  const origin = `http://127.0.0.1:${port}`
  const deadline = Date.now() + 180_000
  for (;;) {
    if (child.exitCode !== null || Date.now() > deadline)
      throw new Error(`wrangler did not start:\n${output}`)
    const ready = await fetch(`${origin}/healthz`).then(
      (response) => response.ok,
      () => false,
    )
    if (ready) break
    await pause(500)
  }
  // Let the probe's own log lines land before the first turn.
  await pause(2_000)
  return { origin, output: () => output, stop }
}

const turnBody = (threadId: string, index: number, content: string) =>
  JSON.stringify({
    context: [],
    forwardedProps: {},
    messages: [{ content, id: `u${index}`, role: "user" }],
    runId: `run-${index}`,
    state: {},
    threadId,
    tools: [],
  })

const post = (origin: string, body: string) =>
  fetch(`${origin}/agui/${encodeURIComponent("/chat#agent")}`, {
    body,
    headers: { accept: "text/event-stream", "content-type": "application/json" },
    method: "POST",
  })

interface AguiEvent {
  readonly type: string
  readonly delta?: string
  readonly message?: string
}
const eventsIn = (sse: string): AguiEvent[] =>
  sse
    .split("\n")
    .filter((line) => line.startsWith("data: "))
    .map((line) => JSON.parse(line.slice("data: ".length)) as AguiEvent)
const textOf = (events: readonly AguiEvent[]) =>
  events
    .filter(({ type }) => type === "TEXT_MESSAGE_CONTENT")
    .map(({ delta }) => delta)
    .join("")

/** What our own log lines in the worker said. */
const marksIn = <T,>(log: string) =>
  log
    .split("\n")
    .filter((line) => line.includes(PREFIX))
    .map((line) => JSON.parse(line.slice(line.indexOf(PREFIX) + PREFIX.length)) as T)

/** The worker's errors, without stack frames (they name folders on this machine). */
const errorsIn = (log: string) =>
  log
    .split("\n")
    .filter((line) => line.includes("[ERROR] "))
    .map((line) => line.slice(line.indexOf("[ERROR] ") + "[ERROR] ".length).trim())

/** Turns of one conversation, one after the other, through one isolate. */
async function sequence(
  server: Awaited<ReturnType<typeof serve>>,
  mock: Aimock,
  threadId: string,
  turns: readonly { readonly says: string }[],
) {
  const requests = []
  for (const [index, { says }] of turns.entries()) {
    const logStart = server.output().length
    const modelStart = mock.getRequests().length
    const started = performance.now()
    const response = await post(server.origin, turnBody(threadId, index, says))
    const body = await response.text()
    const ms = Math.round(performance.now() - started)
    // Wrangler prints workerd's messages a moment after the response.
    await pause(3_000)
    const log = server.output().slice(logStart)
    const events = response.headers.get("content-type")?.startsWith("text/event-stream")
      ? eventsIn(body)
      : undefined
    const connections = marksIn<{ opened?: number; handed?: number }>(log)
    requests.push({
      says,
      status: response.status,
      ms,
      // A response the worker never made is Wrangler's own error page, as text.
      ...(events
        ? { reply: textOf(events), lastEvent: events.at(-1)?.type }
        : { error: body.split("\n")[0] ?? "" }),
      modelCalls: mock.getRequests().length - modelStart,
      connectionsOpened: connections.filter(({ opened }) => opened !== undefined).length,
      connectionsHanded: connections.filter(({ handed }) => handed !== undefined).length,
      handedConnectionsOf: [
        ...new Set(connections.flatMap(({ handed }) => (handed === undefined ? [] : [handed]))),
      ],
      errors: errorsIn(log),
    })
    console.log(JSON.stringify(requests.at(-1), undefined, 2))
  }
  return requests
}

/** One slow streamed turn: what the client got, and what the worker did, in order. */
async function oneStream(server: Awaited<ReturnType<typeof serve>>, threadId: string) {
  const logStart = server.output().length
  const response = await post(server.origin, turnBody(threadId, 0, SLOW_TURN.says))
  const events = eventsIn(await response.text())
  await pause(3_000)
  const log = server.output().slice(logStart)
  const marks = marksIn<{ at: number; event: string; detail: string }>(log)
  const start = marks[0]?.at ?? 0
  return {
    says: SLOW_TURN.says,
    status: response.status,
    reply: textOf(events),
    lastEvent: events.at(-1)?.type,
    errors: errorsIn(log),
    worker: marks.map(({ at, event, detail }) => {
      const sent = eventsIn(detail)
      return {
        ms: at - start,
        event,
        ...(sent.length > 0 ? { sent: sent.map(({ type }) => type), text: textOf(sent) } : {}),
      }
    }),
  }
}

// The recorded run must not be able to reach a provider.
delete process.env.OPENAI_API_KEY
delete process.env.OPENAI_BASE_URL

const folder = realpathSync(mkdtempSync(join(tmpdir(), "b4-blog-edge-pool-")))
cleanup.push(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }))
try {
  const database = await connectDatabase()
  const mock = await createAimock({
    fixtures: [
      ...[...TURNS, ...LATER_TURNS].map(({ says, reply }) => ({
        match: { userMessage: says },
        response: { content: reply },
      })),
      {
        match: { userMessage: SLOW_TURN.says },
        response: { content: SLOW_TURN.reply },
        chunkSize: 20,
        latency: 300,
      } as never,
    ],
  })
  cleanup.push(() => mock.close())

  const app = join(folder, "edge-pool-app")
  buildApp(app)
  const stores = join(app, ".b4/build/stores.mjs")
  const entry = join(app, ".b4/build/app.mjs")
  const generated = { stores: readFileSync(stores, "utf8"), entry: readFileSync(entry, "utf8") }

  const run = async <T,>(
    name: string,
    edits: { readonly stores: readonly Edit[]; readonly app?: readonly Edit[] },
    drive: (server: Awaited<ReturnType<typeof serve>>) => Promise<T>,
  ): Promise<T> => {
    console.log(`\n== ${name}`)
    writeFileSync(stores, generated.stores)
    writeFileSync(entry, generated.entry)
    edit(stores, edits.stores)
    edit(entry, edits.app ?? [])
    const server = await serve(app, {
      B4_PG_WS_PROXY: database.proxy,
      DATABASE_URL: await database.create(`edge_pool_${name}`),
      OPENAI_API_KEY: "not-used",
      OPENAI_BASE_URL: mock.baseUrl,
    })
    try {
      return await drive(server)
    } finally {
      await server.stop()
    }
  }

  const moduleScope = await run("module", { stores: [...MODULE_EDITS, ...WATCH_POOL] }, (server) =>
    sequence(server, mock, "edge-pool-module", [...TURNS, ...LATER_TURNS]),
  )
  const perRequest = await run("request", { stores: WATCH_POOL }, (server) =>
    sequence(server, mock, "edge-pool-request", TURNS),
  )

  // The same CLI, as a copy with log lines in it. Its dependencies stay where they are.
  const copy = join(app, "node_modules/@b4run/cli")
  rmSync(copy)
  mkdirSync(copy)
  cpSync(join(CLI, "dist"), join(copy, "dist"), { recursive: true })
  cpSync(join(CLI, "package.json"), join(copy, "package.json"))
  symlinkSync(join(CLI, "node_modules"), join(copy, "node_modules"), "dir")
  edit(join(copy, "dist/lib/dev/runtime-fetch-core.js"), WATCH_LIFETIME)
  const stream = await run("stream", { stores: WATCH_USE }, (server) =>
    oneStream(server, "edge-pool-stream"),
  )
  const early = await run(
    "early",
    { stores: [...WATCH_USE, ...EARLY_EDITS.stores], app: [...EARLY_EDITS.app, ...WATCH_EARLY] },
    (server) => oneStream(server, "edge-pool-early"),
  )

  // A broken setup must not overwrite a good recording.
  if (perRequest.some(({ status, modelCalls }) => status !== 200 || modelCalls !== 1))
    throw new Error("the generated app did not answer all four requests")

  const recording = {
    recordedOn: new Date().toLocaleDateString("en-CA"),
    versions: {
      "@b4run/cli": versionOf(CLI),
      "@neondatabase/serverless": versionOf(join(CLI, "node_modules/@neondatabase/serverless")),
      hono: versionOf(join(CLI, "node_modules/hono")),
      wrangler: versionOf(join(CLI, "node_modules/wrangler")),
      workerd: JSON.parse(
        readFileSync(
          join(realpathSync(join(CLI, "node_modules/wrangler")), "package.json"),
          "utf8",
        ),
      ).dependencies.workerd as string,
      postgres: database.version,
    },
    compatibilityDate: /compatibility_date = "([^"]+)"/.exec(
      readFileSync(join(app, "wrangler.toml"), "utf8"),
    )?.[1],
    edits: { module: MODULE_EDITS, early: EARLY_EDITS },
    pools: { module: moduleScope.slice(0, TURNS.length), request: perRequest },
    moduleLater: moduleScope.slice(TURNS.length),
    stream,
    early,
  }
  writeFileSync(CAPTURE, `${JSON.stringify(recording, undefined, 2)}\n`)
  writeFileSync(SHOWN, `${JSON.stringify(toShown(recording), undefined, 2)}\n`)
  console.log(JSON.stringify({ stream, early }, undefined, 2))
} finally {
  for (const step of cleanup.splice(0).reverse()) {
    try {
      await step()
    } catch (error) {
      console.error("cleanup:", error)
    }
  }
}
