export type PromptSlug = "scaffold" | "add-a-tool" | "write-a-route" | "write-a-test" | "deploy"

export interface PromptEntry {
  readonly slug: PromptSlug
  readonly title: string
  readonly description: string
  readonly body: string
}

const SCAFFOLD = `Help me build my first B4.run agent. B4.run is the TypeScript framework for LangGraph.js. An agent is a folder: the folder is the route, and each file in its \`tools/\` folder is a tool. B4.run writes each tool's schema from its TypeScript input type.

1. Scaffold the app:
   \`\`\`
   npm create b4-app@latest my-agent
   cd my-agent
   npm install
   \`\`\`
   This creates the default \`basic\` template: one package with a \`/hello\` agent in \`src/app/hello/index.ts\` and one typed \`greet\` tool in \`src/app/hello/tools/greet.ts\`. Pass \`-- --template navlog\` instead for the larger VFR flight planner with subagents, planning, memory, and a web UI.

2. Walk me through the two files. Explain:
   - \`index.ts\` default-exports \`agent({ model, systemPrompt })\`.
   - Each file in \`tools/\` default-exports one async function. The file name is the tool name, the doc comment is its description, and the input type is its schema.
   - \`.b4/b4.generated.d.ts\` is generated. Never edit it.

3. Help me add a second tool in \`src/app/hello/tools/\`. Keep it deterministic, with no network call.

4. Validate the app. None of these need a model-provider key, because the test and the eval replay recorded model responses:
   \`\`\`
   npx b4 check
   npm test
   npm run eval
   \`\`\`

5. Only then run the agent live. Require me to set a real \`OPENAI_API_KEY\`. Never invent or commit a key:
   \`\`\`
   export OPENAI_API_KEY=...
   echo '{"messages":[{"role":"user","content":"Say hello to Ada."}]}' | npx b4 run /hello
   \`\`\`

6. For a dev server, run \`npm run dev\`. It serves Agent Protocol and AG-UI on \`http://127.0.0.1:3000\` and reloads as I edit.

7. Summarize what I can build next: add a route, write an agent harness test, add an eval, or start from the navlog template.

Key packages: \`@b4run/sdk\` (authoring contract), \`@b4run/langgraph\` (graphs/workflows), \`@b4run/langchain\` (LCEL and provider-aware agent materialization), \`@b4run/cli\` (CLI).

Reference: https://b4.run/llms.txt
`

const ADD_A_TOOL = `Help me add a new tool to an existing B4.run app. B4.run discovers shared tools in \`src/tools/*.ts\` and route-local tools in \`src/app/<route>/tools/*.ts\`; their types are generated from TypeScript — no Zod schemas or manual type wiring.

1. Choose the tool's scope before creating it:
   - Put tools reused by multiple routes in \`src/tools/\`. This is where the navlog scaffold keeps \`computeNavlog\` and \`readDoc\`.
   - Put a route-specific tool in \`src/app/<route>/tools/\`. A route-local tool is available only to that route and shadows a shared tool with the same name.

2. Add a TypeScript file with a default export that is an async function. This shared example is the default for the navlog scaffold:

   \`\`\`ts
   // src/tools/<tool-name>.ts
   export default async (input: { readonly /* fields */ }) => {
     // do work
     return { /* output */ }
   }
   \`\`\`

3. The input parameter type and the return type are both inferred. B4.run extracts them at build time and writes them into \`.b4/b4.generated.d.ts\`. The tool becomes available on typed \`ctx.tools\` for eligible workflows and callable graph functions, and \`b4 build\` wires it into generated agent entries.

4. Run \`b4 typegen\` to regenerate types after adding the tool (or leave \`b4 dev\` running — it does this on every file save).

5. For a \`workflow\`, or a callable \`graph\` function that explicitly receives B4.run \`RuntimeContext\`, update \`index.ts\` to call the tool via \`ctx.tools.<tool-name>({ ... })\`. A precompiled raw LangGraph object's \`.invoke()\` treats its second argument as LangGraph \`RunnableConfig\`, not B4.run's typed \`RuntimeContext\`; it keeps the tools its implementation already owns or imports rather than expecting workflow-style \`ctx.tools\`. For an \`agent\` route, leave \`index.ts\` as the default \`agent(...)\` descriptor; B4.run materializes the agent with its eligible tools.

6. Re-run the route with \`b4 run\` and confirm the new tool is invoked end-to-end.

Constraints:
- The default export must be a function (arrow or async function declaration).
- Input and output types must be serializable as JSON.
- \`readonly\` is recommended on input fields; B4.run preserves it through type generation.

Reference: https://b4.run/llms.txt
`

const WRITE_A_ROUTE = `Help me add a new route to an existing B4.run app. Routes are directories under \`src/app/\` where each directory maps to a URL-style pathname (minus route groups).

1. Create the route directory. For a route under a dynamic \`[topic]\` segment:
   \`\`\`
   src/app/<new-route>/[topic]/
   \`\`\`

2. Optionally create \`state.ts\` — the route's Zod state schema:
   \`\`\`ts
   import { z } from "zod"

   export default z.object({
     topic: z.string().default(""),
     question: z.string().default(""),
   })
   \`\`\`

3. Create \`index.ts\` — the route entry. Export exactly ONE of:

   **Workflow** (async function, most common):
   \`\`\`ts
   import state from "./state.js"

   export async function workflow(input: unknown) {
     const parsed = state.parse(input)
     return { ...parsed, result: parsed.topic }
   }
   \`\`\`

   **Graph** (LangGraph graph/workflow):
   \`\`\`ts
   export const graph = /* langgraph graph instance */
   \`\`\`

   **Chain** (LangChain LCEL Runnable):
   \`\`\`ts
   export const chain = /* LCEL runnable */
   \`\`\`

   **Agent** (default descriptor):
   \`\`\`ts
   import { agent } from "@b4run/sdk"

   export default agent({
     model: "gpt-5.4-mini",
     systemPrompt: "You are a helpful assistant.",
   })
   \`\`\`

4. If the route needs tools, add them at the appropriate scope: use \`src/tools/*.ts\` for tools shared across routes, or \`src/app/<new-route>/[topic]/tools/*.ts\` for route-local tools. A route-local tool shadows a same-named shared tool for that route. Then add a typed \`RuntimeContext\` parameter and call the tool through \`ctx.tools\`; otherwise keep the workflow tool-free.

5. Run \`b4 routes\` to confirm B4.run discovered the new route and what pathname it computed. Then \`b4 run '<pathname>'\` with the required state via stdin.

Constraints:
- Exactly one of default \`agent(...)\`, named \`workflow\`, named \`graph\`, or named \`chain\` may be exported from \`index.ts\`.
- Route groups in parentheses \`(public)\` are NOT part of the pathname.
- Dynamic segment values, such as \`topic\`, come from the JSON input when invoking the parameterized route id.
- The \`RouteTools<"/path">\` type is generated from the shared and route-local tools available to that route.

Reference: https://b4.run/llms.txt
`

const WRITE_A_TEST = `Help me write tests for a B4.run route. Pick the right style for the route kind:

1. For an agent route like the navlog scaffold's \`/navlog#agent\`, write a Vitest test with \`createAgentHarness\`, \`script()\` fixtures, and agent matchers:

   \`\`\`ts
   import { fileURLToPath } from "node:url"
   import { afterAll, it } from "vitest"
   import { createAgentHarness, expectFinalMessage, expectToolCalled, script } from "@b4run/testing"

   const appRoot = fileURLToPath(new URL("..", import.meta.url))
   const h = await createAgentHarness({ appRoot, route: "/navlog#agent" })
   afterAll(async () => {
     await h.close()
   })

   it("reads the POH and cites it", async () => {
     h.reset()
     const run = await h.run({
       input: "What does the POH give for cruise at 4000 ft and 2400 RPM?",
       fixtures: script()
         .user("What does the POH give for cruise at 4000 ft and 2400 RPM?")
         .callsTool("readDoc", { path: "poh/cruise-performance.md" })
         .replies("64% BHP, 110 KTAS, 7.1 GPH. [poh/cruise-performance.md, Figure 5-7]"),
     })

     expectToolCalled(run, "readDoc")
     expectFinalMessage(run).toContain("[poh/")
   }, 60_000)
   \`\`\`

2. For deterministic \`workflow\`, \`graph\`, or \`chain\` routes, use a colocated \`run.test.ts\` scenario file:

   \`\`\`ts
   import { scenarios } from "@b4run/sdk/testing"

   export default scenarios("/hello/[tenant]")
     .scenario("returns a greeting", (s) =>
       s
         .input({ tenant: "acme" })
         .expectPassed()
         .expectOutput({ tenant: "acme", greeting: "Hello, acme!" }),
     )
   \`\`\`

3. In the route-scoped builder, \`.input()\` sets the route state and \`.expectOutput()\` matches the returned state. Set \`.expectPassed()\` or \`.expectFailed()\` explicitly. Keep output expectations for deterministic route results, not LLM text exact matches.

4. For an in-process scenario, replace only the external or nondeterministic application tool and assert its calls. Tool names, inputs, and awaited outputs come from the generated route types:
   \`\`\`ts
   import { scenarios } from "@b4run/sdk/testing"

   export default scenarios("/navlog").scenario("uses a controlled METAR", (s) =>
     s
       .input({ messages: [{ role: "user", content: "What is the weather at KSTP?" }] })
       .mockTool("getMetar", async ({ ids }) =>
         ids.map((id) => ({
           id,
           observedAt: "2026-10-04T19:53:00.000Z",
           flightCategory: "VFR",
           windDirDeg: null,
           windKt: null,
           visibilityMi: null,
           ceilingFt: null,
           tempC: null,
           dewpointC: null,
           altimeterHpa: null,
           raw: \`METAR \${id} 041953Z 00000KT 10SM CLR\`,
         })),
       )
       .expectPassed()
       .expectTool("getMetar", (call) =>
         call.calledOnce().withArgs({ ids: ["KSTP"] }),
       ),
   )
   \`\`\`

5. To exercise the live B4.run HTTP boundary instead, use a separate server-backed scenario. Server-backed scenarios cannot use tool mocks:
   \`\`\`ts
   import { scenarios } from "@b4run/sdk/testing"

   export default scenarios("/hello/[tenant]").scenario(
     "returns a greeting via the dev server",
     (s) =>
       s
         .input({ tenant: "acme" })
         .server("http://127.0.0.1:3001")
         .expectPassed()
         .expectOutput({ tenant: "acme", greeting: "Hello, acme!" }),
   )
   \`\`\`
   There is no command-level \`--url\` flag on \`b4 test\`.

6. Run agent Vitest files with the package's test runner (for the scaffold, \`npm test\`). Run route scenario suites with:
   \`\`\`
   b4 test
   \`\`\`

Constraints:
- Agent tests should use fixtures or live mode; do not exact-match raw assistant message arrays with \`.expectOutput()\`.
- \`run.test.ts\` must live in the deterministic route's directory, default-export \`scenarios("/route").scenario(...)\`, and avoid \`describe()\` / \`test()\` wrappers.
- In-process scenarios can replace selected application tools with \`.mockTool()\` and assert calls with \`.expectTool()\`; server-backed scenarios cannot use tool mocks.

Reference: https://b4.run/llms.txt
`

const DEPLOY = `Help me choose and deploy the right B4.run build target. B4.run can emit a self-hosted Node server, an opt-in edge app, generated LangGraph entries, or any combination named in \`build.targets\`.

1. Verify the app before deployment:
   \`\`\`
   b4 verify
   b4 test
   \`\`\`
   \`b4 verify\` covers the app contract, route discovery, typegen, dependency/environment advisories, and runtime readiness. \`b4 test\` runs scenario tests. A configured \`hono\` target is capability-validated by both \`b4 check\` and \`b4 build\`.

2. Optionally catch B4.run HTTP protocol-shape issues before a Node or Hono deploy. Add \`.server("http://127.0.0.1:3001")\` to selected \`scenarios(...)\` builder chains, then run:
   \`\`\`
   b4 dev --port 3001 &
   b4 test
   \`\`\`
   This exercises the Agent Protocol thread lifecycle locally. LangSmith uses a distinct \`assistant_id\` request envelope, so test that platform boundary separately.

3. Make the target decision explicit in \`b4.config.ts\`. Naming targets replaces the defaults, so include every artifact this app needs:

   **B4.run Node runtime — full self-hosted surface**
   \`\`\`ts
   import { config } from "@b4run/cli"

   export default config({ build: { targets: ["node"] } })
   \`\`\`
   This emits \`.b4/build/server.mjs\`, a static module manifest, and a hardened Node 24 Dockerfile. Serve the B4.run runtime directly with \`b4 start\` or build the emitted Dockerfile. Ensure \`@b4run/cli\` is in \`dependencies\`, not \`devDependencies\`. Supply runtime secrets in the process/container environment: \`b4 start\` does not load the file named by \`config.env\`. The Node runtime serves Agent Protocol, AG-UI, middleware, and the configured sandbox. Its default local stores and in-process run/cancel registry require one replica unless thread-keyed stickiness or distributed coordination is guaranteed.

   **Hono edge app — compatible subset only**
   \`\`\`ts
   import { config } from "@b4run/cli"

   export default config({ build: { targets: ["hono"] } })
   \`\`\`
   This emits \`app.mjs\`, \`modules.edge.mjs\`, a per-request Postgres store factory, and \`wrangler.toml\`. It serves Agent Protocol, AG-UI, and middleware, with Postgres-backed checkpoints, threads, and permissions. It cannot serve sandbox, filesystem/shell workspace capabilities, tool-output offloading, route skills, or typed long-term memory; custom store handles are rejected by the capability gate. \`memory.md\` and \`plan.md\` do not activate without a filesystem marker provider. Configure \`DATABASE_URL\` and the generated runtime dependencies, then deploy only after the capability validation passes. Run/cancel coordination remains isolate-local, so the same stickiness/distributed-coordination rule applies.

   **LangSmith entries — platform-owned transport**
   \`\`\`ts
   import { config } from "@b4run/cli"

   export default config({ build: { targets: ["langsmith"] } })
   \`\`\`
   This emits \`.b4/build/langgraph.json\` and per-route entries keyed by \`<routeId>#<kind>\`, such as \`/navlog#agent\`. These are generated graphs, not the B4.run HTTP server: B4.run middleware, AG-UI, and the sandbox manager are absent. The generated config currently sets \`node_version: "22"\`, while B4.run packages require Node >=24. Treat that as an unresolved compatibility mismatch and confirm the platform can run the required Node version before deployment.

4. Build the selected target only after verification and tests pass:
   \`\`\`
   b4 build --clean
   \`\`\`

5. Show me the exact files the build emitted, the command that starts or deploys them, the required runtime environment and storage, and one target-boundary smoke test. Refer to https://b4.run/docs/deployment for the full service and limitation matrix rather than reproducing it.

Reference: https://b4.run/llms.txt
`

export const PROMPTS: readonly PromptEntry[] = [
  {
    slug: "scaffold",
    title: "Build your first B4.run agent",
    description: "Scaffold the basic template, add a typed tool, and run it.",
    body: SCAFFOLD,
  },
  {
    slug: "add-a-tool",
    title: "Add a tool",
    description: "Add a type-inferred tool to an existing route.",
    body: ADD_A_TOOL,
  },
  {
    slug: "write-a-route",
    title: "Write a route",
    description: "Create a new route with workflow/graph/chain.",
    body: WRITE_A_ROUTE,
  },
  {
    slug: "write-a-test",
    title: "Write a test",
    description: "Choose agent harness tests or deterministic route scenarios.",
    body: WRITE_A_TEST,
  },
  {
    slug: "deploy",
    title: "Choose a deployment target",
    description: "Build for the B4.run Node runtime, a compatible edge app, or LangSmith.",
    body: DEPLOY,
  },
]

export function getPrompt(slug: PromptSlug): PromptEntry {
  const entry = PROMPTS.find((p) => p.slug === slug)
  if (!entry) {
    throw new Error(`Unknown prompt slug: ${slug}`)
  }
  return entry
}
