# B4.run App: Coding Agent Instructions

This project uses **B4.run**, a TypeScript-first meta-framework for building graph-based AI agents with the ergonomics of Next.js. When working in this project, follow the B4.run conventions below.

## Project Shape

- **`b4.config.ts`** at the B4.run app root. Every path below is relative to that root: the project root in a single-package app such as the default basic scaffold, and the `server/` package in an app scaffolded from the navlog template. Supported keys include:
  - `appDir`: route directory root; defaults to `src/app`.
  - `backends`: custom filesystem and exec backends for workspace tools.
  - `permissions`: mode plus allow/deny maps for tool and workspace gates.
  - `runtimeStorage`: where a server saves threads, Runs and checkpoints; defaults to a local SQLite file.
  - `checkpointer` and `threadsStore`: separate stores that do not move a server's threads. In-process `b4 run` saves to `checkpointer`.
  - `env`: local env file for `b4 dev` and `b4 verify`; defaults to `./.env`.
  - `toolOutput`: offload large tool results into `workspace/tool-outputs/`.
  - `summarization`: opt-in conversation summary hook for long threads.
  - `sandbox`: execution sandbox configuration.
  - `memory`: long-term memory store, write governance, indexing, and recall tuning.
- **`src/app/`**: all routes live here. A route is a directory containing `index.ts`.
- **`src/app/**/index.ts`**: route entry. MUST export exactly ONE of:
  - `agent`: a `B4Agent` descriptor from `@b4run/sdk`, typically the `default` export. Preferred for LLM-driven routes; tools are wired into the generated graph at build time.
  - `workflow` (async function for explicit code-driven orchestration)
  - `graph` (LangGraph graph instance)
  - `chain` (LangChain LCEL Runnable)
- **`src/app/**/state.ts`**: optional route state schema (default-exported Zod or Standard Schema value). Imported by `index.ts` when the route needs typed state.
- **`src/app/**/tools/*.ts`**: co-located tools. Each file has a default export that is an async function. Types are inferred and written to `.b4/b4.generated.d.ts`.
- **`src/tools/*.ts`**: shared tools (optional). Discovered alongside route-local tools and merged into every route's tool registry. Route-local tools override shared tools with the same name.
- **`src/middleware.ts`**: optional. Default-exports a function returned by `defineMiddleware(...)`. Runs before every local Agent Protocol run, such as `/runs/wait` and `/runs/stream`, and every AG-UI request handled by `b4 dev`.
- **`src/app/**/run.test.ts`**: colocated scenario tests. Default-export a route-scoped suite built with `scenarios("/route").scenario(...)` from `@b4run/sdk/testing`. Each scenario uses `.input()` and an explicit `.expectPassed()` or `.expectFailed()`, followed by expectations such as `.expectOutput()`, `.expectMeta()`, or `.expectError()`. In-process scenarios can use `.mockTool()` and `.expectTool()`; server-backed scenarios use `.server(url)` and cannot use tool mocks.
- **`.b4/b4.generated.d.ts`**: auto-generated. Do NOT edit by hand.
- **`b4:routes`**: virtual module backed by `.b4/b4.generated.d.ts`. If `RouteTools` does not resolve, run `b4 typegen`.

## Pathname Rules

- Directory segments become URL pathname segments.
- Segments in parentheses `(public)` are route groups, excluded from the pathname.
- Segments in brackets `[tenant]` are dynamic. On a server, callers fill them in the agent id (`/hello/acme#agent`) and tools read `ctx.params.tenant`. In-process `b4 run` uses the bracketed id and takes the values from JSON input.

Examples:

- Default basic scaffold: `src/app/hello/index.ts` → route id `/hello`; agent route key `/hello#agent`.
- Navlog scaffold (`npm create b4-app@latest my-app -- --template navlog`): `src/app/navlog/index.ts` → route id `/navlog`; agent route key `/navlog#agent`.
- Route group plus dynamic segment: `src/app/(public)/hello/[tenant]/index.ts` → route id `/hello/[tenant]`; callers pass `tenant` in JSON input.

## Defining an Agent Route

```ts
// src/app/navlog/index.ts
import { agent } from "@b4run/sdk"

export default agent({
  model: "gpt-5.4-mini",
  systemPrompt:
    "You are a VFR flight-planning assistant for a Cessna 172N. Brief the weather, compute the navlog in code, and cite every POH figure.",
  // Optional retry policy:
  // retry: { maxAttempts: 3, baseDelay: 250 },
})
```

- `model` is a `KnownModelId` (autocomplete for listed ids, plus any custom string).
- `provider?: ModelProviderId` is optional. B4.run infers providers for known model families; set it explicitly to one of the supported built-in provider ids for aliases, ambiguous model names, local models, or provider-router model ids. Raw graph/chain routes can still instantiate any provider directly.
- `retry?: { maxAttempts?: number, baseDelay?: number }`: attempts and backoff for each model call.
- Tools in the same route's `tools/` directory (and shared tools in `src/tools/`) are automatically wired into the generated agent graph at `b4 build` time.

## Tool Authoring

```ts
// src/tools/lookupNavaid.ts (shared; the navlog scaffold uses this location)
import type { B4ToolContext } from "@b4run/sdk"
import { findNavaid, type Navaid } from "../lib/navaids.js"

// SNS returns Salinas, a VORTAC, with its coordinates and magnetic variation.
export default async (input: { readonly id: string }, ctx: B4ToolContext): Promise<Navaid> => {
  ctx.signal.throwIfAborted()
  const navaid = findNavaid(input.id)
  if (!navaid) throw new Error(`no navaid record for ${input.id}`)
  return navaid
}
```

- Input type is inferred from the parameter annotation; output type from the return.
- The second parameter is optional but recommended:
  - `ctx.signal`: `AbortSignal` for cooperative cancellation. Pass it to `fetch()` and any awaited operations.
  - `ctx.middleware`: readonly bag populated by `allow({ ... })` in `src/middleware.ts`. Request-scoped context (auth, tenancy, etc.) flows through here.
- Use `readonly` on input fields; B4.run preserves it.
- Take identifiers and the user's own choices, and look the rest up in the tool. Never ask the model to copy a number another tool returned: it can change a digit, and nothing after it can tell.
- Input and output must be JSON-serializable (no `Date`, `Map`, classes, functions).
- Tools may live in either route-local `tools/` (preferred default) OR shared `src/tools/`. Route-local names override shared names.

## Middleware

```ts
// src/middleware.ts
import { allow, defineMiddleware, reject } from "@b4run/sdk"

export default defineMiddleware(async (req) => {
  if (!req.headers["x-tenant-id"]) {
    return reject(401, { error: "missing x-tenant-id" })
  }
  return allow({ tenantId: req.headers["x-tenant-id"] })
})
```

- `MiddlewareRequest`: `{ assistantId, body?, headers, method, params, routeId, url }`.
- `body` is an untrusted, detached parsed JSON envelope on POST execution requests; it is absent on GET requests. Validate values before returning them through `allow(context)`. Editing the snapshot does not rewrite execution input.
- Return `reject(status, body?)` to short-circuit the request, or `allow(context?)` to continue.
- The `context` passed to `allow(...)` is forwarded to every tool as `ctx.middleware`.

## Route Entry: workflow form (alternative to agent)

```ts
// src/app/navlog/index.ts
import type { RuntimeContext } from "@b4run/sdk"
import type { RouteTools } from "b4:routes"
import type { z } from "zod"
import type state from "./state.js"

type NavlogState = z.infer<typeof state>

export async function workflow(
  state: NavlogState,
  ctx: RuntimeContext<RouteTools<"/navlog">>,
) {
  // ctx.signal is the request-scoped AbortSignal.
  // ctx.tools.computeNavlog is fully typed from the shared src/tools/ directory.
  // It takes identifiers and looks up the coordinates, elevations and winds itself.
  const navlog = await ctx.tools.computeNavlog({
    waypoints: [{ id: "KSTP" }, { id: "KRST" }],
    altitudeFt: 4500,
    departureTimeUtc: "1400Z",
  })
  const { distanceNm, eteMin, fuelGal } = navlog.totals // 66 nm, 33 min, 5.5 gal
  return {
    ...state,
    context: `${distanceNm} nm, ${eteMin} min, ${fuelGal} gal`,
  }
}
```

The `RouteTools<"/navlog">` lookup uses the route's pathname as the key. These keys are populated by `b4 typegen`. Run `b4 typegen` if `b4:routes` does not resolve.

## Commands (run via `npx`)

- `b4 add [name]`: add B4.run-authored templates or components.
- `b4 build`: write `.b4/build/langgraph.json` and per-route entry files for LangSmith deployment. Generated route keys are `<routeId>#<kind>` (e.g. `/navlog#agent`).
- `b4 check`: validate app structure/config (lightweight).
- `b4 dev`: local Agent Protocol runtime server.
- `b4 docs [topic]`: print local documentation snippets.
- `b4 eval [path]`: run eval definitions.
- `b4 memory [subcommand] [args...]`: inspect and manage long-term memory.
- `b4 routes`: list discovered routes.
- `b4 run <routePath>`: execute a route once with JSON stdin/stdout.
- `b4 test [path]`: run colocated scenario tests.
- `b4 typegen`: regenerate `.b4/b4.generated.d.ts` and per-route `tools.json` / `state.json`.
- `b4 verify`: full integrity check across app, routes, typegen, deps. Preferred CI gate.
- `echo '{"messages":[{"role":"user","content":"Say hello to Ada"}]}' | b4 run /hello`: execute the default basic scaffold route.
- `echo '{"messages":[{"role":"user","content":"Plan a VFR flight from KSTP to KRST at 4500 feet, departing 1400Z."}]}' | b4 run /navlog`: execute the navlog scaffold route.

## Agent Protocol

`b4 dev` exposes Agent Protocol endpoints, including:

- `GET /healthz`
- `POST /threads`
- `GET /threads/:thread_id`
- `DELETE /threads/:thread_id`
- `POST /runs/wait`
- `POST /runs/stream`
- `POST /threads/:thread_id/commands`

Run and stream bodies take the route key as `agent_id`, an optional `thread_id` and the input:

```json
{
  "agent_id": "/navlog#agent",
  "thread_id": "<id from POST /threads>",
  "input": {
    "messages": [{ "role": "user", "content": "Plan a VFR flight from KSTP to KRST at 4500 feet, departing 1400Z." }]
  }
}
```

To answer a parked human-in-the-loop prompt, read it from `metadata.b4.pending` on `GET /threads/:thread_id`, then send a command to `POST /threads/:thread_id/commands`:

```json
{
  "id": 1,
  "method": "input.respond",
  "params": {
    "namespace": [],
    "interruptId": "<data.interruptId from the pending prompt>",
    "response": { "decision": "once" }
  }
}
```

Copy `namespace` from the pending prompt. `decision` is `once`, `deny`, or `always` when the prompt offers it.

## Packages

- `@b4run/sdk`: authoring contract: `agent`, `defineMiddleware`, `allow`, `reject`, types (`RuntimeContext` carries `signal: AbortSignal`, `AgentConfig`, `ReasoningConfig`, `RetryConfig`, `MiddlewareRequest`, etc.).
- `@b4run/langgraph`: adapter for LangGraph graphs and workflows.
- `@b4run/langchain`: adapter for LangChain LCEL chains.
- `@b4run/cli`: the `b4` CLI. Test helpers live at `@b4run/sdk/testing`.

## Do Not

- Do NOT edit `.b4/b4.generated.d.ts` or files under `.b4/`.
- Do NOT add Zod schemas for tool input/output. Types are inferred from TypeScript source.
- Do NOT export more than one of `agent`/`workflow`/`graph`/`chain` from a single `index.ts`.
- Do NOT pass a filled-in path like `/hello/acme` to `b4 run`. It takes the bracketed route id, such as `/hello/[tenant]`, with values in JSON input. Only a server's agent id can be filled in.
- Do NOT treat `ctx.params` as proof of who is calling. Check it against the principal in middleware.
- Do NOT edit `.b4/build/langgraph.json` by hand. To deploy, run `b4 build` and hand `.b4/build/` to LangSmith.

## Reference

- Full agent-consumable reference: https://b4.run/llms-full.txt
- Compact summary: https://b4.run/llms.txt
- Human docs: https://b4.run/docs/getting-started
