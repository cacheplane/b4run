# create-b4-app

## 0.15.21

### Patch Changes

- Updated dependencies [1bad7b4]
- Updated dependencies [f18a394]
  - @b4run/devkit@0.15.21

## 0.15.20

### Patch Changes

- @b4run/devkit@0.15.20

## 0.15.19

### Patch Changes

- @b4run/devkit@0.15.19

## 0.15.18

### Patch Changes

- @b4run/devkit@0.15.18

## 0.15.17

### Patch Changes

- @b4run/devkit@0.15.17

## 0.15.16

### Patch Changes

- @b4run/devkit@0.15.16

## 0.15.15

### Patch Changes

- Updated dependencies [991ac0c]
  - @b4run/devkit@0.15.15

## 0.15.14

### Patch Changes

- @b4run/devkit@0.15.14

## 0.15.13

### Patch Changes

- @b4run/devkit@0.15.13

## 0.15.12

### Patch Changes

- @b4run/devkit@0.15.12

## 0.15.11

### Patch Changes

- @b4run/devkit@0.15.11

## 0.15.10

### Patch Changes

- @b4run/devkit@0.15.10

## 0.15.9

### Patch Changes

- d5be8ae: Update the Inspector and generated Navlog applications to Next.js 16.4.6. The documentation site and web examples use the same patch.
- 1f8d1c4: Pin B4.run dependencies in new basic and navlog apps to the installed scaffolder version by default. Explicit `--dist-tag` values still take precedence. The devkit test helper now fills the navlog workspace and memory-pgvector dependency specifiers.
- Updated dependencies [d5be8ae]
- Updated dependencies [1f8d1c4]
- Updated dependencies [2362a3b]
- Updated dependencies [306856d]
- Updated dependencies [28e2847]
  - @b4run/devkit@0.15.9

## 0.15.8

### Patch Changes

- @b4run/devkit@0.15.8

## 0.15.7

### Patch Changes

- @b4run/devkit@0.15.7

## 0.15.6

### Patch Changes

- @b4run/devkit@0.15.6

## 0.15.5

### Patch Changes

- @b4run/devkit@0.15.5

## 0.15.4

### Patch Changes

- @b4run/devkit@0.15.4

## 0.15.3

### Patch Changes

- @b4run/devkit@0.15.3

## 0.15.2

### Patch Changes

- Updated dependencies [877b58f]
  - @b4run/devkit@0.15.2

## 0.15.1

### Patch Changes

- @b4run/devkit@0.15.1

## 0.15.0

### Patch Changes

- 8c40afb: The `@b4run/ag-ui` README now documents `B4HttpAgent`'s `responseSchema`, `forwardIdentity`, `B4Activity`'s `renderInChat` and its one-slot caveats (one interrupt slot, no `useDefaultRenderTool()`, `approvals.grants: "off"` only), `useB4ActivityContext`, and `mergeTurnMessages`. The navlog template's CopilotKit notes are verified against `@copilotkit/react-core` 1.77.1, whose `CopilotKit` wrapper no longer defaults `useSingleEndpoint` to `true`.
- 6e1ab4a: The navlog template's tools word their failures ("Couldn't find KXYZ"), its flight-plan approval card names the ICAO items ("7 Aircraft ID") instead of `item7`, and the planner asks once for a UTC time when the pilot gives only a part of the day ("tomorrow morning") instead of failing to resolve it.
- 2684e5c: A structure pass on the navlog template.
  - **Layout:** `WorkbenchLayout` keeps the state both layouts share and renders `DesktopWorkbench` or `PhoneWorkbench`; one `useElementHeight` hook replaces two.
  - **Shell:** `AppShell` composes hooks in `app/lib/` (server status, run errors, drop notices, thread switch, thread titles), and `MemoryPanel` reads its data through `useMemoryCandidates`.
  - **Styles:** `app/theme.css` is now the entry for one stylesheet per part of the app in `app/styles/`, with the palette in `styles/tokens.css`.
  - **Removed:** the markdown planning-brief fallback (pre-structured-answer threads still render in the chat), test-only exports, and unused POH distance helpers.
  - **Lib:** the advisories and winds parsers move out of `weather-selectors.ts`, verdict types live in `verdict.ts`, the eval's scripted runs move to `navlog-quality.fixtures.ts`, and the server's flight category moves to `src/lib/`.
- 73ee0fd: A readability pass on the navlog template, the example new apps start from.
  - **READMEs:** they now describe the current layout, request flow, structured answer and tests. AGENTS.md gains a navlog section.
  - **Memory schema:** its text describes navlog's facts.
  - **Removed:** the unused `state.ts`.
  - **Map:** the marker and label helpers move out of `RouteMap`, and the label priorities are named.
  - **`ThreadWorkbench`:** now has its own file.
  - **Comments and props:**
    - Comments describe the code as it is.
    - Props that both said "brief" now say `weatherBrief` and `planningAnswer`.
- 0d45ab3: The navlog template computes its weather facts in code. `computeNavlog` no longer takes winds: it times each leg, takes the winds-aloft forecast for the time that leg is flown, and returns a `forecast` block with each airport's category now and when you are there, the advisories and their relevance, whether the forecasts reach the flight, and the verdict floor. The weather subagent is retired: the coordinator narrates the computed facts, and the Workbench renders them instead of parsing prose.
- 75c37ef: The navlog template's weather rules (forecast coverage, flight category at a time, advisory relevance and the verdict floor) move into tested pure functions under `server/src/lib/forecast/`, with a winds-aloft station table built by `server/scripts/build-winds-stations.mjs`. The weather tools behave as before.
- d6f294b: The navlog template's route map helpers live together in `web/app/lib/map/`: marker icons (`markers.ts`), label placement (`labels.ts`, `label-dom.ts`), the Leaflet layers `RouteMap` draws (`layers.ts`) and the draft rules (`draft.ts`). `RouteMap` lists its effects in order and only decides when each layer is drawn. `sheet-control.ts` and the button classes (now `buttons.ts`) move from `app/components/` to `app/lib/`. No behavior changes.
- 9065cc4: The navlog template's route bar reorders waypoints: drag a pill along the bar (hold it first on a touch screen), or focus its identifier and press the arrow keys, Home or End. The map previews the new order while you drag, an insertion line marks where the pill lands, a pill held near either end scrolls a long route, Escape cancels, and a live region announces each move.
- 4d96847: The navlog template's en-route weather stays on the route. `findRouteStations` holds a wider corridor to 40 nm and `max` to 8, after a model asked for a 100 nm corridor and listed airports two valleys over as en route. The coordinator now hands the weather subagent the route's legs and its en-route stations as separate, labelled lists, and the subagent fetches winds aloft once per leg and advisories at the route's own waypoints, never per station.
- d6f294b: The navlog template forgets a remembered thread the server no longer serves to this visitor. The sidebar's list lives in browser storage and ownership in the visitor cookie, so clearing the cookie left rows that opened empty and failed on the first message. Before a titled thread opens, the page asks the new guarded `GET /api/threads/:id` route (204 or 404, no thread data), and a 404 removes the thread and opens the next one. The web README explains how to reproduce it locally.
- 4054f36: Update the Inspector to Next.js 16.4.1, the CLI's development dependencies to Hono ^4.13.11 and its Node adapter ^2.1.3, and Vite tooling to 6.4.4. These updates include upstream fixes for Next.js cache/image-processing vulnerabilities and static-path access-control issues in Hono and Vite. The documentation site, web examples, and generated navlog applications use the same patched Next.js version.

  These CLI test dependencies do not impose new runtime minimums on existing applications. Refresh and audit application lockfiles separately to consume patched upstream dependencies.

- Updated dependencies [8c40afb]
- Updated dependencies [a99153a]
- Updated dependencies [6e1ab4a]
- Updated dependencies [2684e5c]
- Updated dependencies [73ee0fd]
- Updated dependencies [0d45ab3]
- Updated dependencies [75c37ef]
- Updated dependencies [d6f294b]
- Updated dependencies [6357657]
- Updated dependencies [c97a074]
- Updated dependencies [9065cc4]
- Updated dependencies [f610118]
- Updated dependencies [53d3bbc]
- Updated dependencies [4d96847]
- Updated dependencies [d6f294b]
- Updated dependencies [4054f36]
  - @b4run/devkit@0.15.0

## 0.14.0

### Patch Changes

- c4238e1: The research template's web client renders media parts (images, audio, video, documents) in user messages and beside tool cards, shows a notice for each part the model did not receive (`b4.content_parts_dropped`), restores media when it hydrates a thread, and offers an image attachment when the route's capability document says its model takes images. The research server ships `renderChart`, a tool that returns a text summary and an inline SVG bar chart. `@b4run/testing`'s agent harness `run({ input })` accepts a list of content parts as well as a string.
- 0b33206: **Breaking:** subagents are presented with AG-UI 1.0's `SUBAGENT_STARTED/FINISHED/ERROR` events and `subagentRunId` attribution; the `b4.subagent` activity is removed. `toAguiEvents` announces a subagent when the `task` tool starts it (`subagentRunId` is the `task` tool-call id; `parentToolCallId`, `parentSubagentRunId` and `description` are carried), tags the child's text, reasoning, tool calls, results, usage and plan with that id, and closes every announced invocation before the run ends — `SUBAGENT_FINISHED { result }` on success, `{ outcome: suspended, interruptIds }` at a child's interrupt (the interrupt carries the child's `subagentRunId`), `SUBAGENT_ERROR` on failure, cancel (`code: "cancelled"`) or a stream that ended first (`code: "unterminated"`). The `task` call is an ordinary tool call again. Removed: `B4_SUBAGENT_ACTIVITY_TYPE`, `B4SubagentActivityContent`, `SubagentActivityCard`, `b4SubagentActivityRenderer`, `subagentActivityContentSchema`, `SubagentActivityContentOutput`; `b4ActivityRenderers` holds the plan renderer only. New in `@b4run/ag-ui/react`: `useSubagentRuns(agent)`, `reduceSubagentRuns`, `EMPTY_SUBAGENT_RUNS`, `isSubagentMessage`, `SubagentPanel` and the `SubagentRun` types. `GET /agui/:routeId` advertises `multiAgent: { supported, delegation, handoffs: false, subagents: [{ name, description }] }` from the subagent registry the `task` tool dispatches from. The research example, the research scaffold and the chat web client render subagents with the panel.
- 0231fb5: Align on AG-UI 1.0.2 and CopilotKit 1.77.1. `@b4run/ag-ui` and `@b4run/cli` now depend on `@ag-ui/core` (and `@ag-ui/encoder`) 1.0.2, the release CopilotKit 1.77.1 and `@copilotkit/angular` 0.5.3 are built on, so an app using them resolves one `@ag-ui/core` version with B4.run. The navlog scaffold generated by `create-b4-app` pins `@ag-ui/client` 1.0.2 and `@copilotkit/react-core`/`@copilotkit/runtime` 1.77.1. The optional peer ranges are unchanged: `@ag-ui/client` `>=1.0.1 <2.0.0` and `@copilotkit/react-core` `>=1.76.0`.
- 01e32ae: The navlog template's memory panel takes less of the chat dock: each candidate is one row with Approve and Delete beside its text, the namespace and confidence move to the tooltip, and the panel is capped at 30% of the dock (25% on a phone) instead of 40%.
- a5949f1: The `navlog` scaffold ships a visitor principal (`src/auth.ts`), route middleware and a thread-access policy that are inert in development and turn on behind a proxy that sets `B4_INTERNAL_TOKEN`, a memory backend switch to Postgres + pgvector on `DATABASE_URL`, and proxy guards in the Workbench (origin allowlist, per-visitor cookie, per-visitor and per-IP rate limit, token injection, owner-only memory approval). The scaffold gains three dependencies, `@b4run/memory-pgvector` (server) and `@upstash/ratelimit` and `@upstash/redis` (web), and now builds the `node` target only, since a thread-access policy cannot ship to LangSmith. The example repository adds a Railway Dockerfile and a Vercel project config for the live demo.
- 194fab1: The navlog scaffold's READMEs, code comments, the `create-b4-app` README and its post-scaffold hint for the `basic` template describe the flight planner; the docs recipes moved to `/docs/recipes/flight-planner` and `/docs/recipes/flight-planner-web-ui` (the old URLs redirect).
- fbbfba6: The `navlog` scaffold's Workbench is map-first: a full-viewport route map (Leaflet, OpenStreetMap), a floating chat dock, flight-category chips with matching airport markers, and a bottom navlog sheet with the legs table, the ICAO flight plan, the brief, print and copy. Phones get one tabbed bottom sheet.
- 4794753: The `navlog` scaffold is now a Cessna 172N VFR flight planner: live aviationweather.gov tools (no key), a POH-grounded `computeNavlog` tool, `weather` and `performance` subagents, and `fileFlightPlan` behind per-call approval. The research corpus, `searchCorpus`, the `researcher` subagent, `runBash` and the Docker sandbox seam are gone from the scaffold. `npm test` runs keyless unit tests of the math and parsers; `npm run eval` replays scripted cases without a key.
- 53e3716: The research scaffold is now the `navlog` template: `npm create b4-app -- --template navlog`. The `research` id still works in `create-b4-app` for one release and prints a deprecation notice; `@b4run/devkit`'s `resolveTemplateDir` accepts only `basic` and `navlog`. The scaffold's route is now `/navlog` (`/navlog#agent`). Only names changed in this release; the flight-planning retheme follows.
- 936b7bf: The package READMEs install with npm, list `create-b4-app`'s `--template basic|navlog` and `--dist-tag` options, install `@b4run/cli` as a runtime dependency, and show a tool that needs approval in the SDK example.
- 936b7bf: The package READMEs show the navlog demo's poster, linked to the full demo video, in place of the README animation.
- Updated dependencies [e2f717a]
- Updated dependencies [ad56b6d]
- Updated dependencies [d0bb6a1]
- Updated dependencies [c4238e1]
- Updated dependencies [0b33206]
- Updated dependencies [d58cf4d]
- Updated dependencies [b25fc3b]
- Updated dependencies [0231fb5]
- Updated dependencies [a5b0f48]
- Updated dependencies [4f66bec]
- Updated dependencies [b7ac51d]
- Updated dependencies [2ab47d1]
- Updated dependencies [01e32ae]
- Updated dependencies [37d02b5]
- Updated dependencies [a5949f1]
- Updated dependencies [194fab1]
- Updated dependencies [84e4dde]
- Updated dependencies [936b7bf]
- Updated dependencies [fbbfba6]
- Updated dependencies [b403739]
- Updated dependencies [aa14c62]
- Updated dependencies [4794753]
- Updated dependencies [4412897]
- Updated dependencies [53e3716]
- Updated dependencies [52b19ec]
- Updated dependencies [b25fc3b]
- Updated dependencies [2ab47d1]
- Updated dependencies [2ab47d1]
- Updated dependencies [feb5f9a]
- Updated dependencies [4e794d7]
- Updated dependencies [03fb4e6]
- Updated dependencies [bcfc8b8]
  - @b4run/devkit@0.14.0

## 0.13.1

### Patch Changes

- 0c76234: Move to AG-UI protocol 1.0 (`@ag-ui/core`/`@ag-ui/encoder` 1.0.1; `@ag-ui/client` optional peer `>=1.0.1 <2.0.0`; validators at `@ag-ui/core/schemas`). Approval grants (new in this release) travel over AG-UI in `metadata.grant` only, on interrupts and on resume entries; a 1.0 client strips a top-level `grant` in both directions. Breaking for AG-UI clients relative to 0.13.0: a cancelled or shut-down run ends with `RUN_FINISHED { outcome: cancelled }` instead of `RUN_ERROR`; a request declaring a foreign protocol major is refused with `400 unsupported_protocol_version`; a null route result is omitted rather than sent as `result: null`; messages carrying image, audio, video or document parts are refused with `422 multimodal_not_supported` until multimodal input lands. `RUN_STARTED` declares `protocolVersion: "1.0"`; a turn that leaves client-provided tool calls parked names them in `outcome.pendingToolCallIds`; 1.0 content parts are read as text; reasoning and activity history is dropped on the way in. Examples and the research scaffold pin CopilotKit 1.76.0 and `@ag-ui/client` 1.0.1 exactly.
- Updated dependencies [0c76234]
- Updated dependencies [c726631]
  - @b4run/devkit@0.13.1

## 0.13.0

### Patch Changes

- Updated dependencies [03795da]
  - @b4run/devkit@0.13.0

## 0.12.0

### Patch Changes

- @b4run/devkit@0.12.0

## 0.11.2

### Patch Changes

- @b4run/devkit@0.11.2

## 0.11.1

### Patch Changes

- Updated dependencies [837bcfb]
  - @b4run/devkit@0.11.1

## 0.11.0

### Patch Changes

- 24fd0fd: The basic template now scaffolds a single `/hello` agent route with one typed `greet` tool. It drops the route group, the `[tenant]` segment and `state.ts`, so a new app starts with the smallest working agent.

  `basic` is now the default template, so `npm create b4-app@latest my-agent` scaffolds it. The research workspace is still available with `npm create b4-app@latest my-agent -- --template research`.

- Updated dependencies [24fd0fd]
  - @b4run/devkit@0.11.0

## 0.10.0

### Patch Changes

- @b4run/devkit@0.10.0

## 0.9.0

### Patch Changes

- @b4run/devkit@0.9.0

## 0.8.36

### Patch Changes

- @b4run/devkit@0.8.36

## 0.8.35

### Patch Changes

- @b4run/devkit@0.8.35

## 0.8.34

### Patch Changes

- @b4run/devkit@0.8.34

## 0.8.33

### Patch Changes

- @b4run/devkit@0.8.33

## 0.8.32

### Patch Changes

- Updated dependencies [0003db2]
  - @b4run/devkit@0.8.32

## 0.8.31

### Patch Changes

- @b4run/devkit@0.8.31

## 0.8.30

### Patch Changes

- @b4run/devkit@0.8.30

## 0.8.29

### Patch Changes

- @b4run/devkit@0.8.29

## 0.8.28

### Patch Changes

- @b4run/devkit@0.8.28

## 0.8.27

### Patch Changes

- @b4run/devkit@0.8.27

## 0.8.26

### Patch Changes

- @dawn-ai/devkit@0.8.26

## 0.8.25

### Patch Changes

- @dawn-ai/devkit@0.8.25

## 0.8.24

### Patch Changes

- @dawn-ai/devkit@0.8.24

## 0.8.23

### Patch Changes

- 7e62bb1: Refresh the GitHub and npm documentation surfaces, add package discovery
  metadata, and introduce reproducible product-loop media. No runtime API changed.
- Updated dependencies [21654e8]
- Updated dependencies [7e62bb1]
  - @dawn-ai/devkit@0.8.23

## 0.8.22

### Patch Changes

- 95abcf5: Expose Dawn planning and subagent progress as bounded standard AG-UI activity
  snapshots. The research web example renders plan checklists and delegated-work
  status from those snapshots, which exclude child prose, prompts, tool inputs,
  tool outputs, and final child answers. The generated research starter renders these
  activities in the web client it ships.
- bedad77: Documentation only: every public export of this package now has an API reference
  page on dawnai.org, and the package README leads with a concise entrypoint. No
  runtime behavior changed.
- 0bf4ed9: Leave CopilotKit telemetry off in a scaffolded app.

  CopilotKit's runtime reports usage by default, so `npm run build` on a freshly
  generated app POSTed to `https://telemetry.copilotkit.ai/ingest` while Next
  collected page data — before the author had written a line of code. The
  generated `web/next.config.mjs` now sets `COPILOTKIT_TELEMETRY_DISABLED` unless
  the environment already says otherwise, so opting back in is still one variable
  away.

  The placement is the fix, not a detail. CopilotKit builds its telemetry client
  at module scope and reads the environment inside that constructor, and ESM
  evaluates imports before the importing module's body — so setting this in the
  route handler that imports the runtime would look correct and change nothing.
  `next.config.mjs` is the first module Next evaluates, for `next build`,
  `next dev` and `next start` alike.

- 56d2758: Scaffold the Dawn Workbench alongside the agent.

  `npm create dawn-ai-app` now generates a two-package npm workspace instead of a
  flat server-only app. `server/` holds everything that used to sit at the project
  root and runs on port 3002; `web/` is the Dawn Workbench — a Next 16 client with
  a thread rail, a streaming transcript, plan and subagent activity cards, tool
  cards, permission prompts that survive a reload, a memory-candidate panel, and a
  connect screen — on port 3010. One `npm install` at the root installs both, and
  the root scripts delegate into the package that owns each job.

  The template's web tree mirrors `examples/research/web` under a parity guard that
  compares the two trees byte-for-byte, so the shipped scaffold cannot drift from
  the example it is dogfooded against.

  Two fixes fall out of the restructure. `dawn verify`'s dependency probe now walks
  parent `node_modules` directories the way Node itself resolves, so hoisted
  workspace dependencies are no longer reported as missing. And the generated web
  package ships an ambient CSS declaration, so `npm run typecheck` succeeds on a
  freshly scaffolded app rather than only after a build has generated Next's own
  type declarations.

- 8ec1cfa: Point new users at a UI after scaffolding. The research template's next steps
  name `npx dawn inspect` (the Inspector the template already installs), and the
  basic template no longer points at a README it does not ship.
- 1f5f3f8: The research scaffold gains a complete npm lifecycle (`install` → `verify` →
  `dev`) and an explicit `.env` handoff, and its AG-UI wiring is checked against
  the packaged build.
- Updated dependencies [95abcf5]
- Updated dependencies [bedad77]
- Updated dependencies [0bf4ed9]
- Updated dependencies [56d2758]
- Updated dependencies [8ec1cfa]
- Updated dependencies [d42774e]
- Updated dependencies [1f5f3f8]
  - @dawn-ai/devkit@0.8.22

## 0.8.21

### Patch Changes

- @dawn-ai/devkit@0.8.21

## 0.8.20

### Patch Changes

- @dawn-ai/devkit@0.8.20

## 0.8.19

### Patch Changes

- @dawn-ai/devkit@0.8.19

## 0.8.18

### Patch Changes

- Updated dependencies [7088072]
  - @dawn-ai/devkit@0.8.18

## 0.8.17

### Patch Changes

- Updated dependencies [1a9ae7b]
  - @dawn-ai/devkit@0.8.17

## 0.8.16

### Patch Changes

- 2da55fa: Require Node 24 (the active LTS) everywhere. npm 10 — bundled with Node 22 —
  cannot install Dawn's scaffold dependency graph (its resolver crashes), while
  Node 24's bundled npm ≥ 11 installs it correctly and ships `node:sqlite`
  unflagged. All packages now declare `engines.node >= 24`, `create-dawn-ai-app`
  refuses to scaffold on older Node with an actionable message, `dawn verify`'s
  runtime preflight enforces the same floor, and the `dawn build` node target
  uses a `node:24-slim` base. Scaffolded apps also no longer declare
  `@dawn-ai/core` as a direct dependency — nothing in a generated app imports it
  (it arrives transitively via the CLI and SDK).
- 3b8ffd5: Scaffold templates now pin `vitest` with a caret (`^4.1.10`) instead of an exact
  stale version. The old exact `4.1.4` pin made fresh `npm install`s crash with
  npm's arborist `edgesOut` bug after an upstream peer-landscape change (vitest
  ≤4.1.9 became uninstallable under npm's strict peer resolution) — a failure
  mode a caret range rides out automatically. Existing broken scaffolds can fix
  themselves with `npm install --legacy-peer-deps` or by bumping `vitest` to
  `^4.1.10`.
- Updated dependencies [2da55fa]
- Updated dependencies [3b8ffd5]
  - @dawn-ai/devkit@0.8.16

## 0.8.15

### Patch Changes

- @dawn-ai/devkit@0.8.15

## 0.8.14

### Patch Changes

- 937be0f: New `@dawn-ai/inspector`: a browser-based runtime inspector (`dawn inspect`) with a
  Memory panel — browse, search (recall-equivalent hybrid), inspect, and govern
  memories with supersede-aware approval. Ships as a scaffold devDependency.

  BREAKING: `MemoryStore` now requires `browse(q?)` and `stats(opts?)`; custom stores
  must implement them (the built-in sqlite/pgvector stores already do, and
  `runMemoryStoreConformance` enforces the contract). The config-facing store type is
  now the full `MemoryStore` contract. `dawn memory approve` now supersedes a
  contradicting active row instead of leaving two actives.

- Updated dependencies [937be0f]
  - @dawn-ai/devkit@0.8.14

## 0.8.13

### Patch Changes

- a7e4ced: Improve the getting-started experience for scaffolded apps. `create-dawn-app`
  now prints next-steps guidance after creating an app (cd / install / test / run
  it live), the templates gain a `dev` script (`dawn dev --port 3000`) so you can
  actually run the agent, and the research template README shows the live path
  (ask a question via `/agui`) plus a pointer to the web-UI recipe.
- Updated dependencies [a7e4ced]
  - @dawn-ai/devkit@0.8.13

## 0.8.12

### Patch Changes

- @dawn-ai/devkit@0.8.12

## 0.8.11

### Patch Changes

- @dawn-ai/devkit@0.8.11

## 0.8.10

### Patch Changes

- @dawn-ai/devkit@0.8.10

## 0.8.9

### Patch Changes

- @dawn-ai/devkit@0.8.9

## 0.8.8

### Patch Changes

- 6fb2b10: Improve the default scaffold and packaged external verification.

  The research scaffold now dogfoods reviewable memory and the Docker sandbox,
  shared scaffold tools can run through sandbox-aware workspace APIs, generated
  apps use pnpm 11 build policy in `pnpm-workspace.yaml`, and packaged scaffold
  tests install the current packed devkit templates instead of stale registry
  contents.

- Updated dependencies [6fb2b10]
  - @dawn-ai/devkit@0.8.8

## 0.8.7

### Patch Changes

- ef2e583: Fix fresh scaffolds failing `npm install`: the app templates pinned `zod@^3.24.0` while `@dawn-ai/sdk` declares an optional peer of `zod@^4`, which npm's strict peer resolution rejects (ERESOLVE) on every new app. Templates now scaffold `zod@^4.0.0` (the template code uses only APIs present in both majors, and `@langchain/core` accepts `^3.25.76 || ^4`).
- Updated dependencies [ef2e583]
  - @dawn-ai/devkit@0.8.7

## 0.8.6

### Patch Changes

- @dawn-ai/devkit@0.8.6

## 0.8.5

### Patch Changes

- @dawn-ai/devkit@0.8.5

## 0.8.4

### Patch Changes

- @dawn-ai/devkit@0.8.4

## 0.8.3

### Patch Changes

- 2744a5c: Add long-term memory. Routes gain a typed, cross-session memory collection via
  `defineMemory({ kind, scope, schema })` in `memory.ts` — the agent gets generated
  `remember`/`recall` tools backed by a namespaced `@dawn-ai/memory` store
  (node:sqlite, deterministic keyword+recency recall). Plus route-local `memory.md`
  profile injection and a `dawn memory` CLI (list/search/inspect/approve/reject/forget).
  Writes default to a `candidate` queue (config `memory.writes`). Ships the `semantic`
  kind; vector recall, episodic/procedural kinds, and the dev inspector UI are deferred.
  The research scaffold template now ships a `memory.ts`/`memory.md` example.
- Updated dependencies [2744a5c]
  - @dawn-ai/devkit@0.8.3

## 0.8.2

### Patch Changes

- @dawn-ai/devkit@0.8.2

## 0.8.1

### Patch Changes

- 306380e: Fix test-harness scenario isolation. `createAgentHarness().reset()` now clears
  the accumulated aimock fixtures (restoring the constructor baseline) instead of
  only swapping the thread id. Previously fixtures were registered additively and
  aimock's matcher is first-match-in-array-order, so a loosely-matched fixture
  from an earlier scenario (a raw `FixtureSet` without a `userMessage`, e.g. the
  offload pattern) could shadow a later run's first model call. This surfaced as a
  HITL permission interrupt that "only fired on the first run." The research
  scaffold's HITL test now shares one harness with `reset()` between tests instead
  of constructing a dedicated one.
- Updated dependencies [306380e]
  - @dawn-ai/devkit@0.8.1

## 0.8.0

### Patch Changes

- README refresh for GTM: SEO keyword pass, a Star/Docs/Discussions CTA band on the root and developer-facing package READMEs, doc links repointed to the live dawnai.org site, and READMEs added for previously-blank packages (`workspace`, `permissions`, `sqlite-storage`, `testing`, `evals`).
- Version realignment: all public Dawn packages now share a single version (`0.8.0`) and release together going forward.

# create-dawn-app

## 0.7.0

### Minor Changes

- 16268a6: Add a "research" scaffold template — a deep-research assistant that showcases
  Dawn's broad capability set (planning, subagents, custom tools + typegen,
  tool-output offloading, AGENTS.md memory, skills, HITL permissions, workspace,
  persistence, tests, and evals) — and make it the default `create-dawn-ai-app`
  output. It runs offline and deterministically out of the box (replay fixtures)
  and against a real model under `--live`. The minimal "basic" template remains
  available via `--template basic`.

### Patch Changes

- c35ccba: The research scaffold template now defaults to the `gpt-5-mini` model (was `gpt-4o-mini`) for its coordinator, researcher subagent, and eval judge.
- Updated dependencies [c35ccba]
- Updated dependencies [16268a6]
  - @dawn-ai/devkit@0.7.0

## 0.6.0

### Minor Changes

- 95ae2f9: `create-dawn-ai-app` now scaffolds a sample `@dawn-ai/evals` eval (`evals/smoke.eval.ts`) plus an `eval` script in new apps, alongside the existing `@dawn-ai/testing` sample test, so a freshly scaffolded app can run `dawn eval` out of the box.

### Patch Changes

- Updated dependencies [95ae2f9]
  - @dawn-ai/devkit@0.6.0

## 0.5.0

### Patch Changes

- @dawn-ai/devkit@0.5.0

## 0.4.0

### Minor Changes

- 1387bd5: `create-dawn-ai-app` now scaffolds a working `test/agent.test.ts` in new apps: it imports `@dawn-ai/testing`, adds it (plus `vitest`) to devDependencies, and wires a `"test": "vitest run"` script. The sample drives the generated `hello/[tenant]` agent route through `createAgentHarness` with an inline `script()` fixture, so a freshly scaffolded app has a passing, CI-safe agent test out of the box. This was deferred until `@dawn-ai/testing` was published to npm (now at 1.0.0).

### Patch Changes

- Updated dependencies [1387bd5]
  - @dawn-ai/devkit@0.4.0

## 0.3.0

### Patch Changes

- @dawn-ai/devkit@0.3.0

## 0.2.0

### Patch Changes

- 82dd52f: Correct package README links and CLI/runtime examples, export the SDK reasoning type, and fix `dawn build` agent deployment entry generation.
- Updated dependencies [82dd52f]
  - @dawn-ai/devkit@0.2.0

## 0.1.8

### Patch Changes

- @dawn-ai/devkit@0.1.8

## 0.1.7

### Patch Changes

- db635b1: Docs overhaul.

  - **Public package READMEs** (`@dawn-ai/sdk`, `@dawn-ai/cli`, `create-dawn-ai-app`) fleshed out with overview, install, key APIs, and links to the website.
  - All package READMEs include the Dawn brand image header.

  No code or runtime behavior changes — README content only.

  - @dawn-ai/devkit@0.1.7

## 0.1.6

### Patch Changes

- @dawn-ai/devkit@0.1.6

## 0.1.5

### Patch Changes

- @dawn-ai/devkit@0.1.5

## 0.1.4

### Patch Changes

- @dawn-ai/devkit@0.1.4

## 0.1.3

### Patch Changes

- @dawn-ai/devkit@0.1.3

## 0.1.2

### Patch Changes

- @dawn-ai/devkit@0.1.2

## 0.0.4

### Patch Changes

- fbe7770: Add codegen wiring to dawn dev and build commands

  - `dawn typegen` now emits `.dawn/routes/<id>/tools.json` and `.dawn/routes/<id>/state.json` alongside the existing `.dawn/dawn.generated.d.ts`
  - `dawn dev` runs typegen on startup and re-runs on state.ts/tools changes (path-based watch routing with 100ms debounce)
  - `dawn build` runs typegen as a pre-step after route discovery
  - App template includes zod-based state.ts for stateful route scaffolding

- Updated dependencies [fbe7770]
  - @dawn-ai/devkit@0.0.4

## 0.0.2

### Patch Changes

- 5c18b2d: Fix workspace:\* protocol leaking into published package dependencies.
- Updated dependencies [5c18b2d]
  - @dawn-ai/devkit@0.0.2

## 0.0.1

### Patch Changes

- 0f32260: Normalize the public Dawn packages for publishing, including release metadata,
  packed artifact validation, and packaged template assets for `@dawn-ai/devkit`.

  Make `create-dawn-app` standalone by default so external scaffolds use release
  channel package specifiers, while keeping explicit internal monorepo scaffolding
  behind a guarded `--mode internal` path.

- Updated dependencies [0f32260]
  - @dawn-ai/devkit@0.0.1
