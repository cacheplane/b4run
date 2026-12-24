<p align="center">
  <img src="https://raw.githubusercontent.com/cacheplane/b4run/main/docs/brand/b4-logo-horizontal-black-on-white.png" alt="B4.run" width="180">
</p>

# @b4run/sdk

The TypeScript SDK for authoring B4.run apps: the runtime functions, such as `agent()`, `defineMemory()` and `defineMiddleware()`, and the types for tools, routes and runtime contracts.

**Use this when:** You are authoring routes, tools, middleware, memory declarations, or typed runtime contracts.

<p align="center">
  <a href="https://9rq8ezyghevy0wop.public.blob.vercel-storage.com/b4/demo/product-loop.mp4">
    <img src="https://raw.githubusercontent.com/cacheplane/b4run/main/apps/web/public/demo/product-loop-poster.webp" alt="The B4.run navlog demo: a VFR flight plan with its navlog sheet in the Workbench. Opens the demo video." width="720">
  </a>
  <br><a href="https://9rq8ezyghevy0wop.public.blob.vercel-storage.com/b4/demo/product-loop.mp4">▶ Watch the 50-second navlog demo</a>
</p>

## Install

Requires Node.js 24 or later. `create-b4-app` usually installs the SDK for you, alongside `@b4run/cli`, because routes run on the CLI's runtime. To add both to an existing app:

```bash
npm install @b4run/sdk @b4run/cli
```

Add `zod` when declaring typed long-term memory:

```bash
npm install zod
```

## Example

Define an agent route whose `issueRefund` tool needs a person's approval:

```ts
// src/app/support/index.ts
import { agent } from "@b4run/sdk"

export default agent({
  model: "gpt-5.4-mini",
  systemPrompt: "Answer support questions clearly and concisely.",
  tools: { approve: ["issueRefund"] },
})
```

```ts
// src/app/support/tools/issueRefund.ts
/** Refund an order. */
export default async (input: { readonly orderId: string }) => {
  return { refunded: input.orderId }
}
```

Each tool is a file with one default export: route-local tools live in the route's `tools/` directory and shared tools in `src/tools/`. A name in `tools.approve` pauses each call until a person answers, and an "always" answer stops the prompts for that tool. Write `{ tool: "issueRefund", allowAlways: false }` instead to ask on every call.

The same package provides adjacent memory and middleware declarations:

```ts
// src/app/support/memory.ts
import { defineMemory } from "@b4run/sdk"
import { z } from "zod"

export default defineMemory({
  kind: "semantic",
  scope: ["workspace", "route"],
  schema: z.object({
    subject: z.string(),
    predicate: z.string(),
    value: z.string(),
  }),
})
```

```ts
// src/middleware.ts
import { defineMiddleware } from "@b4run/sdk"

export default defineMiddleware(() => ({ action: "continue" }))
```

Alternatively, middleware that owns a long-lived resource, such as a database
pool, uses the lifecycle form instead of the function above. `setup` runs once,
lazily, before the first gated request (and is retried on the next request if
it fails); `dispose` runs when the Node runtime shuts down.

```ts
// src/middleware.ts
import { allow, defineMiddleware, reject } from "@b4run/sdk"
import { Pool } from "pg"

let pool: Pool | undefined

export default defineMiddleware({
  async setup() {
    pool = new Pool({ connectionString: process.env.DATABASE_URL })
    await pool.query("select 1")
  },
  async dispose() {
    await pool?.end()
  },
  async handle(req) {
    const token = req.headers.authorization?.replace(/^Bearer /, "")
    if (!token) return reject(401)
    const result = await pool?.query("select user_id from sessions where token = $1", [token])
    const row = result?.rows[0]
    return row ? allow({ userId: row.user_id }) : reject(401)
  },
})
```

The [auth middleware recipe](https://b4.run/docs/recipes/auth-middleware) walks through bearer-token verification. The starter templates resolve the caller once, in `src/auth.ts`, and import it from both `src/middleware.ts` and `src/thread-access.ts`; keep that shape when you add [thread access](https://b4.run/docs/thread-access), so both files agree on who the caller is.

## Runtime and stability

- `@b4run/sdk` is the supported, edge-safe application surface.
- `@b4run/sdk/pure` is a supported, dependency-free edge-safe integration surface.
- `@b4run/sdk/internal/runtime-identity` is dependency-free, edge-safe internal canonical identity and validation plumbing for runtime storage.
- `@b4run/sdk/internal/runtime-schema` is dependency-free, edge-safe internal schema models, validators, and recovery JSON codecs for runtime storage.
- `@b4run/sdk/agent-protocol` is a supported, dependency-free edge-safe contract surface for tooling.
- `@b4run/sdk/testing` is a supported Node-only scenario-authoring surface. It is separate from `@b4run/testing`.

## Private coordinated permission records

The `agent-protocol` storage contracts keep server-derived protected proposal/rule
facts in `RuntimePendingRecord.proposal`, outside projected `PendingInput`.
`RuntimeTransaction.pending.get` requires the full owner, paused generation,
namespace, public input ID and proposal hash. A public interrupt ID alone is
ambiguous across namespaces and later pauses. Native private storage keys are
bounded hashes; full identities and historical pending/grant rows are retained.
`RuntimeTransaction.grants.consume` enforces expiry normally; only its optional
`"deny"` argument permits authenticated negative abandonment while preserving the
current owner, namespace, proposal and paused-generation predicates.

The private storage contracts also expose the current native execution owner and
an optional callback in the existing fenced release transaction. Observed
invocation and required-write settlement commits with owner release. This proves
that boundary, not raw or remote-effect quiescence; started hard-aborted work
remains effectsUncertain, and ownership loss cannot mint a clean proof. Temporary cleanup uses separate private retained authorization
subjects and Run/results, with coherent immutable original-operation reads.
These hooks do not implement explicit Thread deletion or activate transports.

Private `findRun` discovery includes the exact Run lineage and minimal canonical
permission-response receipt authority facts in one immutable native read. The
common service validates complete contributing Agent authority before writer
binding and again in the native transaction. Missing or malformed continuation
facts cannot fall back to root-only authority or caller Thread metadata.
Private operation discovery also projects canonical receipt authority without
input, config, grants or results. Retained retry and receipt lookup authorize
that context before explicit full reads, then recheck the actual committed cut.
The authority context remains usable when its independent Run payload is gone.

## Related

- [`@b4run/cli`](https://www.npmjs.com/package/@b4run/cli) develops, tests, builds, and serves routes declared with the SDK.
- [`@b4run/testing`](https://www.npmjs.com/package/@b4run/testing) provides programmatic harnesses for B4.run applications.
- [SDK API reference](https://b4.run/docs/api/sdk)
- [Agents](https://b4.run/docs/agents)
- [Tools](https://b4.run/docs/tools)
- [Middleware](https://b4.run/docs/middleware)
- [Memory](https://b4.run/docs/memory)
- [Scenario testing](https://b4.run/docs/testing)

## Maturity and support

B4.run is pre-1.0, and its public surface can change. All publishable B4.run packages release together as a fixed group; review the [`@b4run/sdk` changelog](https://github.com/cacheplane/b4run/blob/main/packages/sdk/CHANGELOG.md) and [upgrading guide](https://b4.run/docs/upgrading) before upgrading. For support, use [GitHub Discussions](https://github.com/cacheplane/b4run/discussions); report defects in [GitHub Issues](https://github.com/cacheplane/b4run/issues).

## License

MIT. See the [repository license](https://github.com/cacheplane/b4run/blob/main/LICENSE).
