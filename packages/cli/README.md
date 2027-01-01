<p align="center">
  <img src="https://raw.githubusercontent.com/cacheplane/b4run/main/docs/brand/b4-logo-horizontal-black-on-white.png" alt="B4.run" width="180">
</p>

# @b4run/cli

Command-line development tools and runtime embedding entry points for B4.run applications.

**Use this when:** You are developing, checking, testing, building, serving, or embedding a B4.run runtime.

<p align="center">
  <a href="https://9rq8ezyghevy0wop.public.blob.vercel-storage.com/b4/demo/product-loop.mp4">
    <img src="https://raw.githubusercontent.com/cacheplane/b4run/main/apps/web/public/demo/product-loop-poster.webp" alt="The B4.run navlog demo: a VFR flight plan with its navlog sheet in the Workbench. Opens the demo video." width="720">
  </a>
  <br><a href="https://9rq8ezyghevy0wop.public.blob.vercel-storage.com/b4/demo/product-loop.mp4">▶ Watch the 50-second navlog demo</a>
</p>

## Install

Requires Node.js 24 or later. `create-b4-app` adds the CLI to a new app for you. To add it to an existing app, install it as a regular dependency, not a dev dependency, because the server that `b4 build` emits imports `@b4run/cli` at runtime:

```bash
npm install @b4run/cli
```

## Example

Run the local `b4` binary through `npx` or a `package.json` script:

```bash
npx b4 dev
npx b4 check
npx b4 test
npx b4 build
```

| Command | What it does |
| --- | --- |
| `b4 dev` | Starts the local development runtime with hot reload on `127.0.0.1`. |
| `b4 check` | Validates the app's structure and configuration. |
| `b4 verify` | Checks the app, routes, generated types, dependencies, provider keys and Node version before you run or deploy. |
| `b4 typegen` | Regenerates the route and tool types under `.b4/`. |
| `b4 test` | Runs the app's colocated `run.test.ts` route scenarios. The starters' `npm test` runs vitest instead. |
| `b4 build` | Generates deployment artifacts: a Node server, Dockerfile and LangSmith config by default. |
| `b4 start` | Serves the app in production, on `0.0.0.0:8000` by default. |
| `b4 docs` | Prints the B4.run docs bundled with the installed CLI. |

The [CLI guide](https://b4.run/docs/cli) lists every command and flag.

`b4 start` serves the app without any code of your own. To let application code own the production Node listener instead, import `serveRuntime` from the package root:

```ts
import { serveRuntime } from "@b4run/cli"

const runtime = await serveRuntime({
  appRoot: process.cwd(),
  host: "0.0.0.0",
  port: 8000,
})

console.log(runtime.url)
// Call await runtime.close() during your host's ordered shutdown.
```

## Runtime and stability

- `@b4run/cli` and its `b4` command are supported node-only application and tooling surfaces.
- `@b4run/cli/fetch` is a supported edge-safe integration surface for generated fetch deployments.
- `@b4run/cli/runtime` is Node-only and low-level.
- `@b4run/cli/workspace` is Node-only and low-level: managed-workspace lifecycle for a host process, without the command program.
- `@b4run/cli/testing` is a deprecated, back-compat-only node-only alias of `@b4run/sdk/testing`; it remains supported only for existing imports, and new scenario code should use the SDK subpath.

`serveRuntime()` starts once and does not watch files or run type generation at boot. Use `b4 dev` for the development watcher and generated types.

## Usage reporting

The development-time commands (`dev`, `build`, `add`, `check`, `typegen`, `verify`, `eval`) report an anonymous usage signal when they finish: the command name, CLI version, Node major version, operating system, outcome, a coarse duration bucket, and an error class on failure. `b4 dev` also reports one activation signal the first time an AG-UI run finishes in a session, carrying only the CLI version and the route kind. `b4 start`, the runtime packages, and `create-b4-app` never report, and nothing about your routes, models, prompts, paths, or identity is sent. The first reporting command prints a one-time notice to stderr and creates a random id in `~/.b4/usage-id`. CI and hosted build environments (GitHub Actions, Vercel, Render, Cloudflare Pages, and others) are silent automatically; see [b4.run/privacy](https://b4.run/privacy) for details.

| Variable | Effect |
|---|---|
| `B4_TELEMETRY_DISABLED=1` | Turns usage reporting off. |
| `DO_NOT_TRACK=1` | Turns usage reporting off. |
| `B4_SIGNALS_URL` | Overrides the URL signals are posted to. |

`B4_SIGNALS_URL` is read from the shell environment once at startup, never from a project `.env`. The two opt-out variables are honoured from the shell before anything happens, and from a project `.env` for every send; a project `.env` loads after the command starts, so on the very first run the id file and the notice can still appear before it takes effect.

## Staged coordinated permission service

The shared PermissionService validates the complete pending set across nested
namespaces and atomically consumes grants, closes the exact pause, admits a linked
continuation and records its receipt/journal/dispatch. Exact retries use the
existing original-operation ledger before consumed-pause checks. Always saves an
idempotent intent in that transaction; configured rule I/O runs before started
execution, with failures retaining accepted work and zero protected invocation.
Current deny rules and constraints still prevail.

This service and the core continuation context are staged. `dev/runtime-server.ts`
and `dev/runtime-fetch-core.ts` still use the existing handlers until R8 safe
adapter assembly retires those owners. R8 must enlist actual checkpoint/pause
writes and map real protected tasks/namespaces into fresh per-execution contexts;
B1 must validate a compatible configured rule domain on every worker.

The staged executor accepts exact-Run durable controls, distinguishes owning
creation stream closure from passive observation, and waits for actual provider
unwind before releasing ownership. Deadlines and configured shutdown drain use
the same control path, but shutdown stops waiting for a route that has not
returned 5 seconds after its abort and settles its Run. Shutdown closes new Run
and permission acceptance on its local boot host; authorized accepted receipts
remain reconcilable.
Proved execution loss uses the existing `storage_unavailable` error with bounded
`reason: execution_lost` and `effectsUncertain: true` diagnostics, including when
the exact Run is independently retained after a successor cleans its Thread.

REST creation replaces completion intent; permission continuation preserves it.
Automatic cleanup requires a trusted boot resource preparation capability,
actual unwind or a recorded owner loss, and native generation/head/intent/lease checks. It retains
independent protected Run/results for seven days and commits a durable owned
provider teardown obligation. R8 must wire the real workspace association bridge;
R11 still owns physical teardown retries and explicit deletion, and R12 owns
pruning. The staged producer does not destroy provider resources or activate the
existing handlers. Unknown ownership refuses cleanup.

## Related

- [`@b4run/sdk`](https://www.npmjs.com/package/@b4run/sdk) supplies the route and runtime contracts consumed by the CLI.
- [`@b4run/core`](https://www.npmjs.com/package/@b4run/core) provides the route discovery, configuration, and type-generation primitives used by the CLI.
- [CLI guide](https://b4.run/docs/cli)
- [CLI API reference](https://b4.run/docs/api/cli)
- [Embed the runtime](https://b4.run/docs/embedding)
- [Deployment options](https://b4.run/docs/deployment)
- [`@b4run/cli` changelog](https://github.com/cacheplane/b4run/blob/main/packages/cli/CHANGELOG.md)

## Maturity and support

B4.run is pre-1.0, and its public surface can change. All publishable B4.run packages release together as a fixed group; review the [`@b4run/cli` changelog](https://github.com/cacheplane/b4run/blob/main/packages/cli/CHANGELOG.md) and [upgrading guide](https://b4.run/docs/upgrading) before upgrading. For support, use [GitHub Discussions](https://github.com/cacheplane/b4run/discussions); report defects in [GitHub Issues](https://github.com/cacheplane/b4run/issues).

## License

MIT. See the [repository license](https://github.com/cacheplane/b4run/blob/main/LICENSE).

## Shared Postgres execution

Generated Vercel and Hono Postgres deployments coordinate run ownership across
instances. Another request executing the same thread receives HTTP 409
`run_in_flight` with `Retry-After: 1`; a browser-tool continuation holds the same
ownership boundary while accepting results and resuming the graph. Successful
terminal events are sent after final writes and ownership release, so a client
can immediately submit the next turn.

For custom fetch embeddings, provide one `RequestStores.runAdmission` per request
and construct its checkpoint, thread, permission and client-tool stores with the
admission's fenced pool. See the [Postgres storage package](../postgres-storage/README.md#request-scoped-run-admission)
for the API and transaction limits. Sharing durable stores alone does not
coordinate execution; the default in-memory registry is local to one handler.
This does not add distributed AP cancellation or exactly-once external tool effects.
