import { config } from "@b4run/cli"
import { openaiEmbedder } from "@b4run/langchain"
import { pgvectorMemoryStore } from "@b4run/memory-pgvector"
import { compose } from "@b4run/workspace"
import { localFilesystem } from "@b4run/workspace/node"
import { readOnlyPaths } from "./src/lib/read-only-paths.js"

// Memory backend: SQLite with keyword recall by default, which is what every
// keyless run gets. Postgres + pgvector when DATABASE_URL is set (the live
// demo), and vector recall only on top of that store, when OPENAI_API_KEY is
// set too. The harness lanes set a fake OPENAI_API_KEY pointed at aimock, so an
// embedder keyed on the API key alone would send them embedding calls no
// fixture answers. Both connect lazily, so constructing them here does no I/O.
const databaseUrl = process.env.DATABASE_URL
const embedder = databaseUrl && process.env.OPENAI_API_KEY ? openaiEmbedder() : undefined

export default config({
  appDir: "src/app",

  // The reference corpus is read-only. The workspace is one directory every
  // visitor's turns share, and B4.run's path gate covers only paths outside
  // it, so without this any visitor could get the agent to rewrite the POH
  // tables, the aircraft baseline or AGENTS.md for everyone. Reports,
  // flight plans and offloaded tool outputs stay writable.
  backends: {
    filesystem: compose(readOnlyPaths(["AGENTS.md", "aircraft/", "poh/", "regs/"]))(
      localFilesystem(),
    ),
  },
  // ...and the prompt agrees: AGENTS.md is injected as read-only project
  // guidance, without the default "update it with writeFile" instruction.
  agentsMd: { writable: false },

  // Tool scoping lives on the route (src/app/navlog/index.ts): runBash is
  // denied and fileFlightPlan asks a person before each call.

  // Tool-output offloading. Results above the threshold are spilled to
  // workspace/tool-outputs/ and replaced in-context with a short stub. The
  // Workbench reads computeNavlog's and findRouteStations' results off the
  // wire, so those two are never offloaded, however long the route. readDoc is
  // how an agent reads a spilled result back, and the performance subagent,
  // which has no readFile, uses only readDoc and lookupAirport.
  toolOutput: {
    offloadThresholdChars: 12000,
    previewLines: 10,
    noOffloadTools: ["computeNavlog", "findRouteStations", "readDoc", "lookupAirport"],
  },

  memory: {
    // Keep durable writes reviewable: remember() creates candidates until a
    // developer runs `npm run memory:approve -- <id>`.
    writes: "candidate",
    ...(embedder ? { vector: { embedder } } : {}),
    ...(databaseUrl
      ? { store: pgvectorMemoryStore({ connectionString: databaseUrl, dimensions: 1536 }) }
      : {}),
  },

  // Persistence (SQLite checkpointer + Agent Protocol) is on by default.

  // The node target only: src/thread-access.ts makes threads visitor-owned, and
  // the langsmith target cannot carry a thread access policy, so `b4 build`
  // refuses it rather than deploy every thread endpoint ungated. The live demo
  // runs the node build (main.mjs, Dockerfile.railway).
  build: {
    targets: ["node"],
  },

  // The web client asks for the planning brief as structured UI: its runs send
  // the brief kit's JSON Schema as `forwardedProps.responseSchema`, which
  // B4.run binds on the model as structured output. Only that key, and only
  // on the navlog route; any other `forwardedProps` key is refused.
  server: {
    agui: { clientForwardedProps: { "/navlog": ["responseSchema"] } },
  },

  // --- Capability seam (documented, inactive): cross-origin access ---
  // B4.run sends no `Access-Control-*` header unless this block exists, and
  // `web/` deliberately does not need it: its browser client reaches B4.run
  // through a same-origin Next proxy (`web/app/api/b4/[...path]/route.ts`).
  //
  // server: {
  //   ...,
  //   cors: { origins: ["http://localhost:3010", "http://127.0.0.1:3010"] },
  // },

  // --- Capability seam (documented, inactive): conversation summarization ---
  // summarization: {
  //   enabled: true,
  //   maxTokens: 12000,
  //   keepRecentTurns: 6,
  // },
})
