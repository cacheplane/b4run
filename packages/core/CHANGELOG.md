# @b4run/core

## 0.15.21

### Patch Changes

- f18a394: Stop telling an agent to call built-in tools it doesn't have. Built-in prompt text, tool descriptions and offloaded-result previews now depend on the agent's own tools, for subagents and for any route that denies a tool. By default a subagent sees its plan as read-only, isn't told about skills it can't load, and is told when the rest of a long result isn't available to it. Add the tool to `tools.allow` in the subagent to get the full behavior back. `b4 check` now warns about `skills/` without `readSkill`, `plan.md` without `writeTodos`, and offloaded results without `readFile`.
- b737dcc: Read a tool field's JSDoc comment when it shares a line with the opening `{` or with another field, as in `{ /** The person's full name */ fullName: string }`. Typegen dropped these, so `tools.json` had no description for the field and the model never saw it. The comment still has to come before the field.
- f18a394: Route params now reach your code on a server. Call a dynamic route with its segments filled in, such as `/support/acme#agent` for `/support/[tenant]#agent`, over the Agent Protocol or AG-UI. Tools, constraints, delegation rules and middleware then see `params.tenant` as `"acme"`, including after an approval or a restart. The values come only from that address, never from the request body. The bracketed id still works and carries no params; the server logs a warning the first time a route is called that way. `b4 run --url` calls the filled-in address when the input has the values. `B4ToolContext` and the middleware `after` hook now include `params`.

  On a host without a durable runtime, an AG-UI turn on an existing thread now also needs middleware to admit the caller to every route that wrote to the thread. It returns 404 otherwise, as the durable runtime does.

  `b4 check`, `b4 dev` and `b4 build` now reject a route folder whose param name the run config already uses, such as `[thread_id]` or `[checkpoint_id]` (`B4_E1011`).

- Updated dependencies [b737dcc]
- Updated dependencies [1bad7b4]
- Updated dependencies [f18a394]
- Updated dependencies [b737dcc]
- Updated dependencies [f18a394]
- Updated dependencies [f18a394]
  - @b4run/sdk@0.15.21
  - @b4run/sqlite-storage@0.15.21
  - @b4run/permissions@0.15.21
  - @b4run/workspace@0.15.21

## 0.15.20

### Patch Changes

- Updated dependencies [582cc54]
  - @b4run/sdk@0.15.20
  - @b4run/permissions@0.15.20
  - @b4run/sqlite-storage@0.15.20
  - @b4run/workspace@0.15.20

## 0.15.19

### Patch Changes

- @b4run/permissions@0.15.19
- @b4run/sdk@0.15.19
- @b4run/sqlite-storage@0.15.19
- @b4run/workspace@0.15.19

## 0.15.18

### Patch Changes

- @b4run/permissions@0.15.18
- @b4run/sdk@0.15.18
- @b4run/sqlite-storage@0.15.18
- @b4run/workspace@0.15.18

## 0.15.17

### Patch Changes

- @b4run/permissions@0.15.17
- @b4run/sdk@0.15.17
- @b4run/sqlite-storage@0.15.17
- @b4run/workspace@0.15.17

## 0.15.16

### Patch Changes

- Updated dependencies [e0b4f0e]
  - @b4run/sdk@0.15.16
  - @b4run/permissions@0.15.16
  - @b4run/sqlite-storage@0.15.16
  - @b4run/workspace@0.15.16

## 0.15.15

### Patch Changes

- 991ac0c: Recognize current OpenAI and Anthropic model IDs. Use stateless Responses for GPT-6 tool calls. Use GPT-5.4 mini for new starter routes, memory distillation and the evaluation judge when no model is specified. Explicit model choices remain unchanged.
- Updated dependencies [991ac0c]
- Updated dependencies [e0ee8f8]
  - @b4run/sdk@0.15.15
  - @b4run/permissions@0.15.15
  - @b4run/sqlite-storage@0.15.15
  - @b4run/workspace@0.15.15

## 0.15.14

### Patch Changes

- @b4run/permissions@0.15.14
- @b4run/sdk@0.15.14
- @b4run/sqlite-storage@0.15.14
- @b4run/workspace@0.15.14

## 0.15.13

### Patch Changes

- @b4run/permissions@0.15.13
- @b4run/sdk@0.15.13
- @b4run/sqlite-storage@0.15.13
- @b4run/workspace@0.15.13

## 0.15.12

### Patch Changes

- @b4run/permissions@0.15.12
- @b4run/sdk@0.15.12
- @b4run/sqlite-storage@0.15.12
- @b4run/workspace@0.15.12

## 0.15.11

### Patch Changes

- @b4run/permissions@0.15.11
- @b4run/sdk@0.15.11
- @b4run/sqlite-storage@0.15.11
- @b4run/workspace@0.15.11

## 0.15.10

### Patch Changes

- Updated dependencies [6746ae4]
  - @b4run/sdk@0.15.10
  - @b4run/permissions@0.15.10
  - @b4run/sqlite-storage@0.15.10
  - @b4run/workspace@0.15.10

## 0.15.9

### Patch Changes

- 9e18dc8: Stage atomic permission-batch continuation acceptance, durable remembered-rule intents, and conditional native permission coordinators. Preserve current policy and exact retry receipts before consuming a pause; keep shared handler activation behind the safe adapter integration.
- 9e18dc8: Add shared durable Run admission and indexed submission reconciliation with current authorization, atomic acceptance, and original-default retry recovery. Add one-time runtime storage factory registration for SQLite and Node Postgres. Runtime execution and standard HTTP binding activation remain staged for the shared ExecutionHost cutover.
- 9e18dc8: Add authorized standard Agent catalog resources with canonical route IDs, truthful native capability descriptions, resolved schemas and effective limits. Validate the optional Agent Protocol default at check, build and runtime boot while preserving explicit Agent selection when multiple routes have no default.
- 9e18dc8: Stage bounded, exact-Run active input with atomic checkpoint/application receipts, and nonexecuting reconciliation of stopped native checkpoints before a fresh turn. Preserve current contributor authorization, accepted permission identity, source provenance, and uncertain effects across native restore and retained reads.

  Add internal adapter binding and cooperative native Stop with required checkpoint settlement for the staged runtime. Shared HTTP/native handler activation remains behind the coordinated runtime cutover.

  Persist native task paths for deterministic checkpoint replay, and retain effect uncertainty when hard abort settles at its invocation boundary.

  Validate singleton and batched native permission sources in both canonical storage backends, preserving exact accepted identity and opaque sibling payloads. Automatic shutdown and deadlines preserve already committed permission waits while recording hard-abort uncertainty.

- 1bc3f4f: Add durable, caller-authorized Agent Protocol webhooks on Node with bounded retries and recovery across SQLite and Postgres. Advertise and enforce configurable request, prompt, inbox, observer, output and callback limits.
- 38ae88b: Coordinate runtime memory writes, review and maintenance on SQLite and Postgres. Recheck approvals after concurrent edits, preserve superseded history and commit derived records with their source links. Custom stores need transactional support for managed writes.
- 0877015: Keep the published LangChain runtime dependencies on compatible versions so standalone installs can use the supported minimum of `@langchain/core` and load the CLI.

  Preserve raw graph resume when the application and the adapter load different copies of LangGraph.

- 28e2847: Expose Agent Protocol Store operations and conditional managed memory review. Replace legacy candidate endpoints with Store search, item retrieval, approval and deletion. Update Navlog and its template to preserve review intent across retries.
- Updated dependencies [9e18dc8]
- Updated dependencies [e500428]
- Updated dependencies [3200c51]
- Updated dependencies [9e18dc8]
- Updated dependencies [9e18dc8]
- Updated dependencies [9e18dc8]
- Updated dependencies [9e18dc8]
- Updated dependencies [9e18dc8]
- Updated dependencies [2362a3b]
- Updated dependencies [9e18dc8]
- Updated dependencies [9e18dc8]
- Updated dependencies [101bce1]
- Updated dependencies [9e18dc8]
- Updated dependencies [1bc3f4f]
- Updated dependencies [306856d]
- Updated dependencies [521c8ba]
- Updated dependencies [28e2847]
- Updated dependencies [63b2e05]
  - @b4run/permissions@0.15.9
  - @b4run/sdk@0.15.9
  - @b4run/sqlite-storage@0.15.9
  - @b4run/workspace@0.15.9

## 0.15.8

### Patch Changes

- Updated dependencies [c8e0583]
  - @b4run/sdk@0.15.8
  - @b4run/permissions@0.15.8
  - @b4run/sqlite-storage@0.15.8
  - @b4run/workspace@0.15.8

## 0.15.7

### Patch Changes

- @b4run/permissions@0.15.7
- @b4run/sdk@0.15.7
- @b4run/sqlite-storage@0.15.7
- @b4run/workspace@0.15.7

## 0.15.6

### Patch Changes

- Updated dependencies [09a33c0]
  - @b4run/sdk@0.15.6
  - @b4run/permissions@0.15.6
  - @b4run/sqlite-storage@0.15.6
  - @b4run/workspace@0.15.6

## 0.15.5

### Patch Changes

- Updated dependencies [9e8e99e]
  - @b4run/sdk@0.15.5
  - @b4run/permissions@0.15.5
  - @b4run/sqlite-storage@0.15.5
  - @b4run/workspace@0.15.5

## 0.15.4

### Patch Changes

- Updated dependencies [dec5fef]
  - @b4run/sdk@0.15.4
  - @b4run/permissions@0.15.4
  - @b4run/sqlite-storage@0.15.4
  - @b4run/workspace@0.15.4

## 0.15.3

### Patch Changes

- @b4run/permissions@0.15.3
- @b4run/sdk@0.15.3
- @b4run/sqlite-storage@0.15.3
- @b4run/workspace@0.15.3

## 0.15.2

### Patch Changes

- 877b58f: Require patched Zod 4 releases in package, scaffold and example dependencies.
  Refresh body-parser and Undici resolutions and constrain private integration
  paths to patched Zod and MSAL versions, with downstream schema, authentication
  and CopilotKit compatibility coverage.
- Updated dependencies [877b58f]
  - @b4run/sdk@0.15.2
  - @b4run/permissions@0.15.2
  - @b4run/sqlite-storage@0.15.2
  - @b4run/workspace@0.15.2

## 0.15.1

### Patch Changes

- d5b7efd: Emit and persist versioned tool steps with epoch timestamps, stable source ids, and explicit failures. Start execution updates only after permission and argument gates allow the tool body. Carry final steps in AG-UI result metadata, restore v1 and legacy steps with producer timing, and exclude provider tool results from inbound conversation.
  - @b4run/permissions@0.15.1
  - @b4run/sdk@0.15.1
  - @b4run/sqlite-storage@0.15.1
  - @b4run/workspace@0.15.1

## 0.15.0

### Patch Changes

- 3777065: A client's response schema now travels as AG-UI's own `forwardedProps.responseSchema` instead of a `hashbrown` body key, and the provider-facing schema name is `b4_response` (it was `hashbrown_response`). B4.run no longer reads `hashbrown`. A client that still sends `hashbrown.responseSchema` gets an unconstrained reply until it moves the schema to `forwardedProps`.

  `server.agui.clientForwardedProps` now also takes a per-key allow list: an object mapping a route id, or `"*"` for every route, to `true` or the `forwardedProps` key names it accepts. For example, `{ "/chat": ["responseSchema"] }`. A key the route does not accept is refused with `422 forwarded_props_not_allowed`, and the message names it. The array form keeps its meaning (any key on the listed routes). The setting is now shape-checked at boot, so a malformed value fails on startup instead of reading as closed. A route's `output.structuredOutput` capability is now `true` only where the route accepts `responseSchema`.

- Updated dependencies [6e1ab4a]
- Updated dependencies [319eec9]
  - @b4run/sdk@0.15.0
  - @b4run/permissions@0.15.0
  - @b4run/sqlite-storage@0.15.0
  - @b4run/workspace@0.15.0

## 0.14.0

### Patch Changes

- d0bb6a1: A parked call keeps its running label after a reload. When a permission gate (tool, command, path or memory) parks a call whose tool has a `display`, the interrupt envelope now carries `step: { icon, label }`, the `display.running` label and icon the runtime streamed as the call's `running` `b4.step`. The envelope is checkpointed with the interrupt, so `GET /threads/:id/turns`, `/events` and `/pending_interrupts` return it, and AG-UI clients find it at `metadata.step`. `eventsFromState` replays it as the parked call's `running` step, so a restored awaiting step shows the same label and icon as the live run, and the approval card reads "The agent wants to file N738ZU KSTP to KRST" instead of "wants to use fileFlightPlan". The field is additive; an interrupt parked before this release restores as before. Tool run contexts carry the display as `step`.
- c8b0675: AG-UI `TOOL_CALL_RESULT.content` now carries the tool's output — the text the model received — instead of the serialized LangChain `ToolMessage`. Permission interrupts name the tool call they gate (`toolCallId`; command, tool and memory gates), a tool, command or memory gate raised inside a subagent also carries `subagentRunId`, and every permission prompt advertises its answers as `responseSchema: { type: "string", enum: ["once", "always", "deny"] }`.
- 1180d4c: **Breaking:** every tool call now returns a `ToolMessage` whose `additional_kwargs.b4_step` is complete (`status`, `startedAt`, `settledAt`, the gate `decision`, and the display's icon, label and sources), display or not; the `task` tool returns a `ToolMessage` (not a string) carrying `b4_step` and `b4_subagent` with the child's checkpoint namespace; a thrown tool's error message is built by the converter with a `failed` step, and a branded denial persists as a `denied` step (with `decision: "deny"`) on a `success` ToolMessage — not a failure, so a denied `returnDirect` call still ends the run with the denial as its result. Raw `GET /threads/:id/state` readers see the new keys. Permission gates report `once | always | deny` into the tool context (`onGateDecision`). The runtime stamps `b4:turn` (`done | failed | stopped`, `error`, `endedAt`) on the head checkpoint's metadata when a run ends (never on a parked head, only on a head the turn wrote), and both checkpointers gain `listNamespaces(threadId)`.

  `@b4run/ag-ui/view` gains `turnsFromState(input)`: rebuild a thread's `TurnsView` from its checkpoint history and parked interrupts by synthesising the AG-UI events the live stream would have carried and folding them through the unchanged `reduceTurns`; output carries `warnings` for ignored stamps. `GET /threads/:id/turns` serves it in the next release. Threads written before these stamps do not restore.

- 52b19ec: A new `b4.config.ts` option, `agentsMd: { writable: false }`, presents `workspace/AGENTS.md` to agent routes as read-only project guidance instead of agent memory. The injected block is headed `# Project guidance`, says the file is maintained by the app's authors, and tells the model not to modify it, in place of the default `# Memory` header's `writeFile` instruction. The over-64 KiB notice uses the same header. The default (`writable: true`, or no `agentsMd`) is unchanged. The option changes only the prompt; enforce it with a `FilesystemMiddleware` over `backends.filesystem` that refuses writes to `AGENTS.md`, and deny or gate `runBash` for routes that can reach the workspace, since a shell command bypasses that middleware.

  `b4 check` and route preparation validate the option through one resolver and reject, with the new `B4_E1010` (Invalid agentsMd config), an `agentsMd` that isn't an object (`agentsMd: false` included), an unknown key in it such as `writeable`, and a non-boolean `writable`, so a misspelled or mistyped key inside `agentsMd` is an error rather than silently leaving the file writable. `CapabilityMarkerContext` gains `agentsMd?: { writable: boolean }`, which the agents-md marker reads.

- 2c33a3f: `GET /agui/:routeId` now reports a `multimodal` section for an `agent()` route: `input.image`, `input.pdf`, `input.audio` and `input.video` come from the route model's LangChain profile with the provider's converter limits — the same judgment that keeps or drops each part at run time — and `image`/`pdf` describe the inline `data` source (URL support varies by provider and is reported by the dropped-parts warning). `input.file` and `output` are always `false`. The section is omitted for a raw runnable, a chain/graph/workflow route, or a provider package that is missing or cannot be read; the rest of the document is unaffected. `@b4run/langchain` exports `readModelProfile`, which reads a model's profile off its provider class without constructing it.

  Client-provided tool results may carry content parts. A `role: "tool"` answer's parts are stored as sent and replayed to the model under the tool-result rules; the UI gets every part on `TOOL_CALL_RESULT`. A call closed by the abandon path replays the stored result as its text and logs a warning. The 64 KiB result cap is measured on text/JSON with inline media bytes excluded.

  - `ClientToolCallRecord.result` and `ClientToolCallStore.answer`'s `result` widen from `string` to `B4MessageContent` (`@b4run/sdk`); `ClientToolResumeValue.clientToolResult` widens the same way (`@b4run/core`). A custom store must keep and return parts.
  - `@b4run/sdk` exports `encodeClientToolResult`/`decodeClientToolResult`: a part list is kept in the existing text column as a self-describing JSON envelope. Text results, including rows written before this release, are stored and read back unchanged; no migration. A rollback to an earlier release reads a stored part-list result as its JSON envelope text; resume or abandon such calls before downgrading. The SQLite and Postgres stores use the codec and gained a direct `@b4run/sdk` dependency.
  - The dropped-parts warning again ends by pointing at `GET /agui/<route>` for what the route accepts.

- 61e5922: Approval grant records are now pruned. Every `InterruptGrantStore` gains `prune({ before })`, which deletes records whose `voidedAt` is before `before` and nothing else. `voidOutstanding` now also voids consumed grants whose prompt the thread moved past (every unvoided row of the thread not in the keep list), so a consumed grant is voided once its resumed turn completes and ages out from there; a consumed grant whose resume never completed, and an outstanding grant however old, are never deleted: in both cases the prompt is still parked, and a parked prompt with no grant row resumes without a grant under `approvals.grants: "optional"`. The SDK memory store, `@b4run/sqlite-storage` and `@b4run/postgres-storage` implement both; a custom store must match.

  `approvals.grantStore` is now shape-checked at boot while grants are on: a store missing any method, `prune` included, fails the boot naming the missing methods. A custom store written before this release must add `prune`.

  The runtime sweeps the store wherever it voids superseded grants, at most once an hour per store, and a failing sweep is logged without affecting the turn. The window is the new `approvals.grantRetentionMs` (default 7 days, a positive integer of at most one year, anything else fails the boot). `b4 approvals prune [--retention <ms>]` runs the same pass by hand.

- b25fc3b: A route can require approval on every call of a tool, with no standing approval possible: write the `tools.approve` entry as `{ tool: "fileFlightPlan", allowAlways: false }` instead of the bare name (bare names keep today's behavior, and the two forms mix in one list). For such a tool every call prompts in interactive mode even when the permission store holds an allow rule for it, the interrupt envelope carries `allowAlways: false`, and the AG-UI interrupt advertises `responseSchema.enum: ["once", "deny"]`, so the activity kit's approval card offers only Allow once and Deny. A client that answers `always` anyway gets `once`: the call runs, nothing is persisted, and the step records `once`. Bypass mode still allows and a deny rule still denies; non-interactive mode and contexts without interrupts fail closed, an allow rule notwithstanding, so a headless run of such a tool needs bypass. `@b4run/sdk` exports `ApproveEntry`, `NormalizedApproveEntry` and `normalizeApproveEntries`; `b4 check` validates the object form (unknown names, malformed entries, overlap with `constrain`), and the reserved `task` check covers it. The navlog example and scaffold approve `fileFlightPlan` this way, so on a shared permission store one visitor can no longer approve filing for everyone.
- b61e133: Client tool call records are now pruned. Every `ClientToolCallStore` gains `prune({ before })`, which deletes answered or voided records settled before `before` and outstanding records whose `expiresAt` is before `before`, and keeps every outstanding record that is unexpired or has no expiry. The SDK memory store, `@b4run/sqlite-storage` and `@b4run/postgres-storage` implement it; a store set in `server.agui.clientToolStore` must implement it too, or the boot fails naming the missing method.

  The runtime sweeps the store when an AG-UI turn settles, at most once an hour per store, and a failing sweep is logged without affecting the turn. The window is the new `server.agui.clientToolRetentionMs` (default 7 days, a positive integer of at most one year, anything else fails the boot), never shorter than `clientToolTtlMs`. `b4 client-tools prune [--retention <ms>]` runs the same pass by hand.

- 00b85cf: Long-term memory can now be scoped to the caller. `memory.resolveScope` runs per request and receives `principal`, the caller `src/auth.ts` resolved, so `resolveScope: ({ principal }) => (principal ? { user: principal.id } : {})` gives each caller its own memory.

  **Behavior change:** a dimension a route's `memory.ts` declares and `resolveScope` leaves without a value now makes memory unavailable for that request. `remember` and `recall` answer that memory is unavailable, the memory index is empty, and no episode is recorded. The request no longer falls back to the shared `workspace+route` namespace. An app that declared `user` or `tenant` without resolving it must resolve it, or drop the dimension.

  With a `src/auth.ts`, `GET /memory/candidates` lists only the caller's own namespaces (and shared ones), and approving or rejecting another caller's candidate answers `404`. `defineAuth` accepts `canReviewMemory(principal)` to let a reviewer see every namespace. Apps without an auth file are unchanged.

- fc59949: A `readFile`, `writeFile`, `editFile` or `listDir` call that parks for approval outside the workspace now names the tool call it gates: the path gate's permission interrupt carries `toolCallId` like the command, tool and memory gates already did, so an AG-UI client attaches the approval to the call's step instead of showing it unanchored. `createWorkspaceFs` accepts an optional `toolCallId`, and the `ctx.fs` handed to a route's own tools carries the call's id.
- bcfc8b8: An app can now declare one place that resolves who is calling: `src/auth.ts` default-exports `defineAuth({ authenticate })`. B4.run calls `authenticate` once per request, before middleware and the thread-access policy, and passes the result to middleware and the thread-access policy as `req.principal` and to every tool as `ctx.principal`. A principal is any object with a string `id`. `undefined` makes the request anonymous, `reject(...)` answers it before any endpoint runs, and a throw or malformed result fails it with a 500.

  `b4 typegen` declares the type `authenticate` resolves to on `B4Register`, so `ctx.principal` is typed. The node and web build targets carry `src/auth.ts` in their build, and the `langsmith` target refuses an app that has one. An auth file that does not default-export `defineAuth` fails the boot with `B4_E3005`. The harness takes a `principal` option, and `createAgentProtocolInjector` takes `auth`.

  **Breaking:** `ThreadAccessRequest.headers` is removed. A thread-access policy that read identity from headers must move that read into `src/auth.ts` and use `req.principal`. The `basic` and `navlog` templates are migrated, and the `navlog` template no longer ships `src/middleware.ts`.

- 91726d5: The tool-call record behind client-provided tools now covers every tool call on an AG-UI run where the store is resolved (a route listed in `server.agui.clientTools`, `server.agui.clientToolStore` set, or the default `.b4/client-tool-calls.sqlite` still present from an earlier opt-in), on every route. A server tool call is recorded as identity only — thread, route, run, tool name, issued and settled times; no result text — and is never answerable. A `role: "tool"` message is consumed only when it names an open client call this server issued; one naming a server call, a closed call, or nothing is history. `RUN_FINISHED`'s `pendingToolCallIds` is now read from the record, scoped to the calls this run left parked.

  - `ClientToolCallRecord` gains `kind` (`"client" | "server"`) and `settledAt`; `ClientToolCallStore` gains `settle`; `ClientToolRecorder` gains `issue` and `settle`. An operator-supplied `clientToolStore` must implement `settle` or the boot fails naming it. The SQLite and Postgres stores append migration 2 (`kind`, `settled_at`); existing rows read as `client`.
  - The client-tool-call prune now also deletes server rows settled before the window (`server.agui.clientToolRetentionMs`); open rows of either kind are never deleted.
  - `B4ToolDefinition` gains an optional `clientTool: true` marker, set only by the client-tool stub. `@b4run/ag-ui`'s `pendingToolCallIds` option may return a Promise; a rejection ends the run as `RUN_ERROR`.

  Behavior changes on an app with a store:

  - Every server tool call on every AG-UI route is written to the store before it runs and settled after; a write failure fails that tool call. With the store unavailable, server tool calls on AG-UI runs fail until it is back. Apps with no store are unchanged.
  - Rolling upgrades on a shared Postgres store: a replica on the previous version has no `kind` filter and reads new server rows as open client rows (it may void them). Nothing becomes answerable, but finish the rollout before mixing traffic.

- 18bc4fd: A tool call blocked by `tools.approve` or `tools.constrain` now returns its denial reason branded (`toolDenial(reason)` / `isToolDenial` / `TOOL_DENIAL` from `@b4run/sdk`) instead of a bare string. The model receives exactly the same text as before. The runtime can now tell a denial from a successful result, so a tool's `display.done` and `display.sources` are no longer asked to describe a denial as if it were output: the call's `b4.step` `completed` event carries the icon only, with no label or sources.
- bbc7871: Tools can export `display` (`ToolDisplay`): an icon and `running`/`done`/`sources` functions that say how a call reads to a person. The runtime evaluates it per call, streams it to AG-UI clients as `CUSTOM` `b4.step` events (`running` as the call starts, `completed` as it returns — both before the result; `failed` after an error result for every tool), and keeps it on the checkpointed tool message (`additional_kwargs.b4_step`). `b4 check` validates the export. The built-in workspace, memory, skill, plan and subagent tools ship labels. Built-in tools now carry labels, so the Agent Protocol stream gains `step`/`subagent.step` chunks.
- b1ae324: A refused workspace operation settles as a denial, not a failure. When the permission gate refuses `runBash` (a person chose Deny, a deny rule matched, or non-interactive mode failed closed) or a file tool's path, the built-in workspace tool now returns the reason as a branded denial result, the way `tools.approve` does, instead of throwing it. The model reads "Permission denied by user: …" as the call's result rather than "Error: … Please fix your mistakes.", and the call's step settles as `denied`, so B4.run's chat components show "Denied" instead of a failed step. A workspace handle used directly (`ctx.fs`) still throws.
- Updated dependencies [e6cfa3d]
- Updated dependencies [29acd56]
- Updated dependencies [1180d4c]
- Updated dependencies [52b19ec]
- Updated dependencies [2c33a3f]
- Updated dependencies [ed43d4f]
- Updated dependencies [5caad96]
- Updated dependencies [61e5922]
- Updated dependencies [b25fc3b]
- Updated dependencies [b61e133]
- Updated dependencies [fd0c456]
- Updated dependencies [00b85cf]
- Updated dependencies [03fb4e6]
- Updated dependencies [bcfc8b8]
- Updated dependencies [936b7bf]
- Updated dependencies [936b7bf]
- Updated dependencies [91726d5]
- Updated dependencies [bbd4a0c]
- Updated dependencies [9547137]
- Updated dependencies [18bc4fd]
- Updated dependencies [bbc7871]
- Updated dependencies [d45b2dc]
  - @b4run/sdk@0.14.0
  - @b4run/sqlite-storage@0.14.0
  - @b4run/workspace@0.14.0
  - @b4run/permissions@0.14.0

## 0.13.1

### Patch Changes

- f9350c4: `agent({ retry })` now applies to each model call instead of the whole run. `maxAttempts` (default 3) becomes the chat model's `maxRetries` (`maxAttempts - 1`), so LangChain retries each model request, including later calls in a tool loop, up to that many times; `maxAttempts: 1` now fails fast. Before, LangChain's default of 6 retries applied whatever `retry` said, and B4.run restarted the whole run on top of it when nothing had streamed yet.

  B4.run also sends a model call again after a capacity rate limit that LangChain hands back without retrying (a `429` with no `Retry-After`), waiting `min(baseDelay * 2^n + jitter, 10s)`. A `429` whose `Retry-After` is over 60 seconds (LangChain waits out shorter ones itself) isn't retried: the error surfaces at once, keeping the wait in `retryAfterMs`. This is the only place `baseDelay` applies; it was previously never read on an agent route. A quota `429` isn't retried, an abort during the wait stops it, and a response that fails after part of it streamed isn't retried, so no token is sent twice. The run itself is never restarted, so tools never run twice, and a transient error outside the model call (for example a checkpointer connection reset before the first event) now fails the turn instead of being retried with the run.

  The route's summarization model gets the same `maxRetries` (`defaultSummarize` and a custom `summarize` receive it as `maxRetries`), and the `b4 memory consolidate` / `reflect` model takes its attempts from a new `memory.distill.retry: { maxAttempts }` in `b4.config.ts` (default 3 per call, instead of LangChain's 6). `memory.distill.retry` is validated by `b4 check` and by the `b4 memory consolidate` / `reflect` commands (not by `b4 dev` or the runtime, which never read `memory.distill`): a `baseDelay` (distillation has nothing for it to pace), an unknown key in `memory.distill` or its `retry` (including a near-miss case typo such as `Distill`, `distil`, or `Retry`), a non-object parent, `memory: null` or `memory.distill: null` (previously read as empty), a misplaced `retry`/`maxAttempts`, or a `maxAttempts` that isn't a whole number of at least 1 fails with the new error code `B4_E1009` (Invalid memory config) instead of falling back to the default. `modelMaxRetries(retry)` is exported for other code that builds a chat model from an agent's `retry`.

  An invalid `retry` (a `maxAttempts` below 1 or not a whole number, a negative `baseDelay`) now fails the route when it first runs, and so does an unknown key on the `retry` object (for example `maxAttemps`) or a non-object `retry` — the error names the bad key and the valid keys, `maxAttempts` and `baseDelay`. A route that exports its own LangChain runnable keeps its model's own `maxRetries`, and is no longer restarted on a failure either if it streams; one with only `invoke` (no `streamEvents`) is still re-run whole by the legacy fallback, up to 3 times on a message-matched transient error.

- a683816: Validate the AG-UI run envelope in the runtime, and close client-supplied `tools` and `forwardedProps` by default.

  `POST /agui/:routeId` used to accept whatever AG-UI's schema would parse and hand it on: `threadId: ""`, a whitespace-only `runId`, a megabyte-long id and `state: "nope"` all reached route code, so every app that cared re-checked B4.run's own wire format by hand — and had to re-check it again each time the protocol grew a field. Those four are now structurally validated before anything else runs, and a body that parses but is not one B4.run will act on is a `422` under the new `B4_E5401`, with a machine-readable `error.details.code` (`invalid_envelope`, `invalid_thread_id`, `invalid_run_id`, `invalid_state`).

  **Breaking for apps that pass client tools.** `tools` and `forwardedProps` are not an app's inputs — they are the caller's attempt to add to what the _route_ decided, and a client that sends `tools: [...]` on a route whose tool set the server chose is asking for authority it was not given. A non-empty `tools` or `forwardedProps` is now REJECTED (`422`, `client_tools_not_allowed` / `forwarded_props_not_allowed`) unless the route names itself in the new `server.agui` config, because silently ignoring a field is indistinguishable from honoring it and a client cannot tell which happened. An empty `tools: []` / `forwardedProps: {}` — what an AG-UI client sends when it has nothing to add — is unaffected, so an ordinary client sees no change. A route that genuinely wants them opts in:

  ```ts
  server: { agui: { clientTools: ["/chat"], clientForwardedProps: ["/chat"] } }
  ```

  This turns a silent narrowing into a loud one. `fromRunAgentInput` has never interpreted client `tools`, so a client that sent frontend tools — a CopilotKit frontend action, for instance — already got a run that ignored them; it now gets a `422` instead, which is the point.

  CopilotKit clients to check before upgrading: `useFrontendTool` (and any other hook that registers a tool definition) puts it in `tools` on every run, and CopilotKit's generated suggestions run with `tools: [copilotkitSuggest]` and `forwardedProps: { toolChoice }`. Static suggestion lists (`useConfigureSuggestions` with `{ title, message }` entries) and render-only hooks (`useRenderTool`) send neither, so B4.run's own examples and scaffolds are unaffected.

  The check runs before route middleware and before the thread-access policy: it needs no I/O, takes no resume claim and reads no thread row, so no app middleware is handed an envelope the runtime has already refused, and no policy is asked to authorize — or create a row for — a request that is about to be rejected. `resume` is deliberately not decided there, because whether a turn genuinely resumes depends on what is parked in the checkpointer, which is only readable once the policy has authorized this caller for that thread; `resolvePendingResume` still rejects a resume that matches no pending interrupt (`409`, `stale_interrupt`) at the point where the answer is known.

  Closes #735.

- 17f16ea: Add **approval grants**: a single-use capability bound to one parked tool call, minted when B4.run parks a human-in-the-loop approval and required when that approval is answered.

  Until now a parked approval was addressed by `interruptId` and `resumeKey`, and neither is a credential — `interruptId` is a timestamp plus ~31 bits of `Math.random`, disclosed in the persisted envelope, and `resumeKey` is LangGraph's deterministic position hash. `ThreadAccessPolicy` gates _who_ may touch a thread, but disclosure control is not consumption control: inside a session that legitimately holds the thread, nothing stopped the same approval being answered twice (applying a financial allocation twice) or an approval minted against an earlier proposal being applied to the current one. Replay protection was emergent from LangGraph advancing the checkpoint, not enforced or tested.

  A grant is 32 CSPRNG bytes, stored only as a SHA-256 hash in a B4-owned table added by an additive versioned migration under the existing `runMigrations` advisory lock. It is minted at the park site in `@b4run/core`, reaches the client on the channels that already carry the prompt (the AG-UI interrupt, `GET /threads/:id/pending_interrupts`, the attach `state` frame), and comes back as an opaque `grant` on the resume entry. Consumption is a conditional `UPDATE … WHERE consumed_at IS NULL` — atomic, durable, replica-safe. A reused grant gives `409 grant_consumed` echoing the recorded decision rather than re-executing; a wrong grant gives `403 grant_invalid`, indistinguishable from "no such row" so the endpoint is not an oracle; a grant whose parked call the thread has moved past is voided and gives `409 stale_interrupt`. `deny` and `cancelled` consume the grant too — a denial is a decision, and a re-answerable denial is a replay surface of its own.

  Off by default. `approvals.grants` in `b4.config.ts` takes `"off"` (unchanged behavior), `"optional"` (an interrupt that **has** a grant requires it; one parked without a grant resumes as before — the softness is per-interrupt-age, never per-request, or `"optional"` would be a bypass), or `"required"`. The minter is injected through LangGraph's `config.configurable`, the same channel this repo already uses for live per-call identity, so nothing in core's call graph grows a storage handle. That injection is optional by construction, and the absence **fails closed**: under `"required"`, a park with no minter aborts the turn loudly rather than parking a prompt that cannot be answered safely.

  Two limits, stated rather than implied. At-most-once _delivery_ is not exactly-once _effect_ — an application's own idempotency key does not become redundant. And the plaintext grant is at rest in the checkpointer's `writes`, because the park site carries it in the interrupt envelope; the hash-only grant store protects the consumption ledger, not the checkpoint.

- 3b1be6e: Client-provided tools over AG-UI (cacheplane/b4run#743). On a route named in `server.agui.clientTools`, the model can now call the tools an AG-UI client defines (CopilotKit's `useFrontendTool`, for example). Before, the opt-in only made the `tools` field accepted.

  Each client tool becomes a tool the model sees as `client_<name>`. When the model calls one, the server records the call and parks the turn. The client sees the tool-call frames under its own name and an ordinary `RUN_FINISHED`, runs the tool, and sends `{ role: "tool", toolCallId, content }` on its next run. The server matches that result against its record of calls it issued, on this thread and route, still outstanding and unexpired, and resumes the turn. Resent history is ignored, and each result is used once. A new user message, or a call older than `server.agui.clientToolTtlMs` (default 10 minutes), abandons the unanswered call: it is closed with "The client did not return a result for this tool call." and the new message runs.

  - Definitions are bounded (32 tools, 1,024-character descriptions, 8,192-character and 8-level `parameters`, 32,768 characters in total across names, descriptions and serialized `parameters`) and refused with a `422` otherwise. Each result is capped at 64 KiB of UTF-8 (`413 client_tool_result_too_large` when a run answers with a larger one; a larger one resent in history is dropped and the call is abandoned). The bounds cap context budget; they do not prevent prompt injection.
  - A new reserved `clientTool` permission key gates client tool calls: exact match, allowed by default, `deny` refuses, never inherits a `tool:<name>` entry, and never offers `always`.
  - New `ClientToolCallStore` with an in-memory store (`@b4run/sdk`), a SQLite store (`@b4run/sqlite-storage`, the node default at `.b4/client-tool-calls.sqlite`) and a Postgres store (`createPostgresClientToolCallStore` in `@b4run/postgres-storage`). Set `server.agui.clientToolStore` on edge or serverless targets and on multi-instance deployments; with no store, client tool runs are refused with `503 client_tool_store_unavailable`.

  Behavior changes:

  - Tool names starting with `client_` are now reserved. A route with an authored or capability tool named `client_*` fails preparation, and `b4 check` reports an authored one.
  - `POST /agui/:routeId` request bodies are capped at 8 MiB (`413 payload_too_large`) on every route. Long histories with many inline images can reach it.
  - On AG-UI, a request whose last message is a `role: "tool"` message now counts as `resuming: true` for thread-access policies, on every route.
  - `POST /threads/:thread_id/resume`, `POST /threads/:thread_id/runs/stream` and `POST /threads/:thread_id/runs/wait` refuse with `409 client_tool_pending` while a client tool call is parked on the thread; the call is answered or abandoned through the AG-UI endpoint. A new Agent Protocol run there would drop the park and leave the model's tool call with no result.
  - On AG-UI, a request whose last message is a `role: "tool"` message now takes the thread's resume claim on every route, so a concurrent request on the same thread may get `409 resume_in_progress`.
  - On an opted-in route, a trailing `role: "tool"` message that answers nothing is now a no-op (an empty `RUN_STARTED` / `RUN_FINISHED`) instead of re-running the newest user message.
  - AG-UI turns now void superseded approval grants when they settle, as the Agent Protocol run handlers already did.

- Updated dependencies [f9350c4]
- Updated dependencies [a683816]
- Updated dependencies [17f16ea]
- Updated dependencies [3b1be6e]
- Updated dependencies [c7282f4]
- Updated dependencies [b0605d7]
  - @b4run/sdk@0.13.1
  - @b4run/sqlite-storage@0.13.1
  - @b4run/permissions@0.13.1
  - @b4run/workspace@0.13.1

## 0.13.0

### Patch Changes

- 0d06d72: Workspace agents get an `editFile` tool and ranged `readFile`. `editFile({ path, oldText, newText, replaceAll? })` replaces an exact span of an existing file through the same permission-gated handle as `readFile` and `writeFile`, and refuses when `oldText` is missing or ambiguous (overlapping matches count) instead of guessing. It edits UTF-8 files only and refuses any other file without touching it. `readFile` accepts optional 1-based, inclusive `startLine`/`endLine` and prefixes a ranged read with a `[<path> lines a-b of N]` header; a read without a range is unchanged. The tool descriptions now steer models to read large files in ranges and change them with `editFile` rather than rewriting them in full with `writeFile`, which risked truncating large files.

  Tool scoping: a route that denies `writeFile` also loses `editFile`, so existing `deny: ["writeFile"]` routes stay read-only. Name `editFile` in `allow` to keep it. An allow-list naming `writeFile` does not grant `editFile`. `b4 check` warns when `approve` names an `editFile` that a `writeFile` deny withholds.

- Updated dependencies [f2ee6cf]
- Updated dependencies [3b489a5]
- Updated dependencies [0dd8fff]
- Updated dependencies [1da86ae]
- Updated dependencies [79c5f63]
- Updated dependencies [fcf6d83]
  - @b4run/workspace@0.13.0
  - @b4run/permissions@0.13.0
  - @b4run/sqlite-storage@0.13.0
  - @b4run/sdk@0.13.0

## 0.12.0

### Patch Changes

- ef4c901: Agent routes now run on LangChain's `createAgent` instead of LangGraph's deprecated `createReactAgent`, and a `returnDirect` tool ends the run only when it succeeds. A failed call (the tool threw, or the model's arguments failed its schema) now goes back to the model, which can correct the call and retry; the first successful result ends the run. Previously the error ended the run, so a validating tool could not use `returnDirect`.

  B4 installs its own `createAgent` middleware for what `createReactAgent` did through options: prompt fragments re-rendered from live state, summarization's condensed history, and tool errors returned to the model as `status: "error"` results in the same `Error: … Please fix your mistakes.` form as before. A route without summarization or a `returnDirect` tool keeps the same number of graph steps per model/tool turn, so `recursionLimit` budgets are unchanged.

  `@b4run/langchain` now depends on `langchain` ^1.5.12, and its `@langchain/core` peer range rises from ^1.1.47 to ^1.2.12 (the range `langchain` itself requires).

  - @b4run/permissions@0.12.0
  - @b4run/sdk@0.12.0
  - @b4run/sqlite-storage@0.12.0
  - @b4run/workspace@0.12.0

## 0.11.2

### Patch Changes

- @b4run/permissions@0.11.2
- @b4run/sdk@0.11.2
- @b4run/sqlite-storage@0.11.2
- @b4run/workspace@0.11.2

## 0.11.1

### Patch Changes

- Updated dependencies [c282336]
  - @b4run/sdk@0.11.1
  - @b4run/permissions@0.11.1
  - @b4run/workspace@0.11.1
  - @b4run/sqlite-storage@0.11.1

## 0.11.0

### Minor Changes

- 54aa602: A tool module can export `returnDirect = true` to end the run on its result instead of handing control back to the model for another turn. LangGraph's prebuilt agent already routes such a tool straight to the end of the graph; B4 now reads the export during tool discovery, carries it on the tool definition, and sets it on the LangChain tool. The run's last message is then the tool result: no closing assistant message is produced, the AG-UI stream ends after `TOOL_CALL_RESULT`, and a middleware `after` hook sees an empty final message. A non-boolean export is a discovery error.

### Patch Changes

- a30db23: LangChain dependencies move to their current releases: `@langchain/core` 1.2.12, `@langchain/langgraph` 1.4.17, `@langchain/langgraph-checkpoint` 1.1.5, `@langchain/openai` 1.5.13, `@langchain/anthropic` 1.5.11, `@langchain/google-genai` 2.3.2, `@langchain/xai` 1.4.13 and `@langchain/openrouter` 0.4.13, with the peer ranges raised to match. The lockfile is deduplicated so that every workspace package resolves the same single copy of `@langchain/langgraph` and `@langchain/core`.
- Updated dependencies [a30db23]
  - @b4run/sqlite-storage@0.11.0
  - @b4run/permissions@0.11.0
  - @b4run/sdk@0.11.0
  - @b4run/workspace@0.11.0

## 0.10.0

### Patch Changes

- Updated dependencies [71bccb3]
  - @b4run/workspace@0.10.0
  - @b4run/sqlite-storage@0.10.0
  - @b4run/permissions@0.10.0
  - @b4run/sdk@0.10.0

## 0.9.0

### Patch Changes

- 9927409: Derive tool schemas with the app's own `tsconfig.json` and fail loudly on unresolved input types. The tool program `extractToolSchemasForRoute` / `extractToolTypesForRoute` build now reads the nearest `tsconfig.json` above the app root (honoring `extends`, `paths`, and `baseUrl`; an explicit `tsconfig` option is also accepted), so an input type imported through a path alias no longer resolves to `any` and derives its real schema. When a declared input type still resolves to `any`/`unknown`, or an import it depends on does not resolve, extraction throws `UnresolvedToolInputTypeError` naming the tool file, the type, and the tsconfig used; `b4 typegen` and `b4 verify` surface it as a failure instead of writing `{ properties: {} }`. Tools that take no input (`{}`, `Record<string, never>`, no parameter) keep working.
- Updated dependencies [7c9627f]
- Updated dependencies [516c038]
- Updated dependencies [6a59e00]
- Updated dependencies [7410154]
  - @b4run/sdk@0.9.0
  - @b4run/workspace@0.9.0
  - @b4run/sqlite-storage@0.9.0
  - @b4run/permissions@0.9.0

## 0.8.36

### Patch Changes

- 6d16bb1: Add `build.vercel.maxDuration`, the runtime function's `maxDuration` in seconds. A composed function under `build.vercel.functions` could already declare one; the runtime function — the one that runs the agent, and so the one a long tool-using run outgrows — could not, leaving the ceiling to the project's dashboard setting with no way to state it in the repository.

  Omitted, nothing changes: no `maxDuration` is written and Vercel applies the project default. Set, the value is written onto `functions/<name>.func/.vc-config.json` and `validateVercelOutput` requires exactly that value there, so the published tree cannot disagree with the config it was built from. The duration is validated as a positive integer under `B4_E1003`, by the same assertion the composed functions use.

  - @b4run/permissions@0.8.36
  - @b4run/sdk@0.8.36
  - @b4run/sqlite-storage@0.8.36
  - @b4run/workspace@0.8.36

## 0.8.35

### Patch Changes

- 814f4f9: `b4 check` no longer reports a clean `0 routes discovered` for an app whose `package.json` lacks `"type": "module"`. Route discovery now fails with `B4_E1006` naming the app root's `package.json`, and a route `index.ts` with no recognisable export fails with `B4_E1007` naming the file, the exports it found, and, when the module was loaded as CommonJS, the nested `package.json` that caused it — listing every unrecognised route entry in the app in one error rather than one per run. Closes #685.
- 80aa142: Route discovery reports every route `index.ts` that exports more than one of `agent`, `workflow`, `graph`, or `chain` in a single run, as the new `B4_E1008`, naming each file and the kinds it exported. The message used to omit the file path and threw from inside the route walk, so an app with several of these surfaced them one per run.
- 12726b4: Type `build.targets` in `config()` as the union of known build target names (`"node" | "langsmith" | "hono" | "vercel"`, exported as `BuildTargetName`) instead of `readonly string[]`, so a misspelled target such as `"vercell"` fails to type-check rather than at `b4 build`. The union is derived from the new `BUILD_TARGET_NAMES` tuple in `@b4run/core`, and the CLI's target registry is typed over it, so the two cannot drift. Untyped configs are still validated at build and check time with the same error message.
- 0aa4d42: Let `build.vercel` describe the whole Vercel Build Output tree: a `static` directory with an optional SPA fallback, extra Node `functions` bundled from an entry with `runtime`/`maxDuration`/`supportsResponseStreaming`, and `routes` ordered ahead of the filesystem phase, the runtime function, and the SPA fallback. The runtime function is named `b4.func` once static assets are configured (or whatever `functionName` says) so it no longer shadows `static/index.html`; a bare runtime build still emits `index.func` behind the same catch-all. `validateVercelOutput` accepts the composed tree while keeping the runtime function config exact.

  Under a SPA fallback the runtime route is scoped to the surfaces the runtime owns — `/healthz`, `/readyz`, `/agui`, `/threads`, `/memory` — so every other path reaches the SPA document. A surface missing from that list would serve HTML with a 200 instead of reaching the runtime, so the composed route is covered by a test per surface.

  The runtime function now declares `supportsResponseStreaming: true`. It serves SSE on `/agui/:routeId` and `/threads/:id/runs/stream`, and without the flag Vercel's Node launcher buffers the response, so a deployed frontend received nothing until a run finished. Extra functions could already opt in; the function that always streams could not.

  Every `build.vercel` rejection now carries the `B4_E1003` code and its docs link, so a malformed `static.dir` reports the same way as an unknown option rather than printing a bare line.

  These keys join `reconcileVercelJson` in one validated `build.vercel`: a single resolver owns the shape, so `b4 check` and `b4 build` reject an unknown key or a malformed value the same way for every option, and the composed tree is only built from a shape that was checked.

- 765e6e1: Correct the `build.vercel` type documentation for the unconditional runtime function name. `functionName` documented its old conditional default, and `build.vercel` described a bare build as emitting `functions/index.func`. Both now say `b4`, matching what the target emits.
- acfc786: Let the `vercel` build target publish somewhere other than `.vercel/output`: `b4 build --out-dir <dir>` or `build.vercel.outDir` in `b4.config.ts`, resolved relative to the app root, with the flag taking precedence. A directory that contains the app root is rejected before anything is written, and `--out-dir` is an error when `"vercel"` is not a configured target.

  Relax the Vercel output validator so a composed Build Output tree still validates: `config.json` must be version 3 and contain a route whose `dest` is `/index`, rather than matching the exact catch-all the build writes. Extra routes and top-level keys added after the build are accepted.

- 10a6cbb: Add `build.vercel.reconcileVercelJson` so a prebuilt Vercel flow (`vercel deploy --prebuilt`, no Vercel Git integration) can opt the `vercel` target out of `vercel.json` reconciliation. With it set to `false`, `b4 build` neither requires, writes, nor inspects a committed `vercel.json` whose `buildCommand` would never run, and no longer fails on a committed `fluid: false`. Because reconciliation stays on unless the flag is exactly `false`, `b4 check` and `b4 build` reject every near miss with `B4_E1003` — a non-boolean value, a non-object `build.vercel`, an unknown key inside it, or the flag misplaced directly on `build` — rather than reading as configured while still reconciling. Fluid compute guidance is unchanged for the deployed project.
- Updated dependencies [89a5958]
- Updated dependencies [814f4f9]
- Updated dependencies [c9a4d87]
- Updated dependencies [80aa142]
  - @b4run/workspace@0.8.35
  - @b4run/sdk@0.8.35
  - @b4run/sqlite-storage@0.8.35
  - @b4run/permissions@0.8.35

## 0.8.34

### Patch Changes

- @b4run/permissions@0.8.34
- @b4run/sdk@0.8.34
- @b4run/sqlite-storage@0.8.34
- @b4run/workspace@0.8.34

## 0.8.33

### Patch Changes

- @b4run/permissions@0.8.33
- @b4run/sdk@0.8.33
- @b4run/sqlite-storage@0.8.33
- @b4run/workspace@0.8.33

## 0.8.32

### Patch Changes

- 0003db2: Add provider-owned managed workspaces with immutable source capture, durable installation ownership and associations, resumable creation/deletion, and incarnation-scoped compute sessions. Node builds retain verified source artifacts; tools receive permission-bound initial bytes and workspace provenance. Docker implements managed preparation and recovery. Add file metadata and binary reads, disposable workspace execution, and isolated test-harness cleanup. Migrate the code-fixer example to ordinary author tools with independently verified, approval-bound candidate export.
- Updated dependencies [0003db2]
- Updated dependencies [9e3c42e]
- Updated dependencies [0003db2]
- Updated dependencies [0003db2]
- Updated dependencies [0003db2]
  - @b4run/workspace@0.8.32
  - @b4run/sqlite-storage@0.8.32
  - @b4run/sdk@0.8.32
  - @b4run/permissions@0.8.32

## 0.8.31

### Patch Changes

- @b4run/permissions@0.8.31
- @b4run/sdk@0.8.31
- @b4run/sqlite-storage@0.8.31
- @b4run/workspace@0.8.31

## 0.8.30

### Patch Changes

- 18c7b61: Route skills, `plan.md`, and `memory.md` now work on the `hono` and `vercel` targets: `b4 build` bundles them into the static manifest and the runtime serves them through the new `staticMarkerFs` in `@b4run/core`. The build no longer gates skills off those targets; instead `b4 build` and `b4 check` enforce a per-file size limit (32 KiB for `SKILL.md` and `memory.md`, 64 KiB for `plan.md`) and fail with `B4_E1005` by name. `@b4run/core` also exports `MAX_PLAN_BYTES` and `MAX_MEMORY_BYTES`.
- 6039fd2: Preserve null in generated tool parameter schemas, including required and optional nullable fields, and validate null alternatives without accepting unrelated values at runtime.
- Updated dependencies [80a98ad]
  - @b4run/sdk@0.8.30
  - @b4run/permissions@0.8.30
  - @b4run/workspace@0.8.30
  - @b4run/sqlite-storage@0.8.30

## 0.8.29

### Patch Changes

- Updated dependencies [481489e]
  - @b4run/sdk@0.8.29
  - @b4run/permissions@0.8.29
  - @b4run/workspace@0.8.29
  - @b4run/sqlite-storage@0.8.29

## 0.8.28

### Patch Changes

- Updated dependencies [39ceb2e]
  - @b4run/sdk@0.8.28
  - @b4run/permissions@0.8.28
  - @b4run/workspace@0.8.28
  - @b4run/sqlite-storage@0.8.28

## 0.8.27

### Patch Changes

- Updated dependencies [b05b96d]
  - @b4run/sdk@0.8.27
  - @b4run/permissions@0.8.27
  - @b4run/workspace@0.8.27
  - @b4run/sqlite-storage@0.8.27

## 0.8.26

### Patch Changes

- c7fd197: Add `server.cors`, off by default.

  A Dawn server sends no `Access-Control-*` header unless `dawn.config.ts` sets
  `server.cors`. With the block absent the runtime answers exactly as it did
  before — no header on any response, and `OPTIONS` still falling through the
  route table to its 404. Opening a server to other origins is a deployment
  decision, so nothing is inferred.

  ```ts
  server: {
    cors: {
      origins: ["https://app.example.com"];
    }
  }
  ```

  Set it when a browser client talks to Dawn directly rather than through a
  same-origin proxy. Origins are compared exactly after normalizing case and a
  trailing slash; note that `localhost` and `127.0.0.1` are different origins to
  a browser, so list both if your dev client may be opened at either.

  Every response carries the headers, including error responses and the shutdown
  503 — a browser that cannot read a 404 reports an opaque CORS failure instead,
  which is the most confusing way to debug this. A request from an origin that
  is not on the list is still served normally and simply carries no CORS header;
  answering 403 there would break non-browser clients that happen to send an
  `Origin`. A preflight from a disallowed origin does get a 403.

  The policy is validated once at boot, so a malformed origin list fails on
  startup rather than on the first cross-origin request. `origins: "*"` combined
  with `credentials: true` is rejected outright: browsers refuse a wildcard
  allow-origin on a credentialed request, so accepting it would produce a server
  that looks configured and fails only in the console.

  Defaults for the rest: `credentials` false; `methods` `GET, POST, DELETE,
OPTIONS`; `headers` echoes the browser's own `Access-Control-Request-Headers`;
  `exposeHeaders` empty; `maxAgeSeconds` 600.

  CORS controls which origins a browser will let read a response. It does not
  decide who may call the server — pair it with `defineThreadAccess`.

  - @dawn-ai/permissions@0.8.26
  - @dawn-ai/sdk@0.8.26
  - @dawn-ai/sqlite-storage@0.8.26
  - @dawn-ai/workspace@0.8.26

## 0.8.25

### Patch Changes

- @dawn-ai/permissions@0.8.25
- @dawn-ai/sdk@0.8.25
- @dawn-ai/sqlite-storage@0.8.25
- @dawn-ai/workspace@0.8.25

## 0.8.24

### Patch Changes

- @dawn-ai/permissions@0.8.24
- @dawn-ai/sdk@0.8.24
- @dawn-ai/sqlite-storage@0.8.24
- @dawn-ai/workspace@0.8.24

## 0.8.23

### Patch Changes

- 7e62bb1: Refresh the GitHub and npm documentation surfaces, add package discovery
  metadata, and introduce reproducible product-loop media. No runtime API changed.
- Updated dependencies [7e62bb1]
  - @dawn-ai/permissions@0.8.23
  - @dawn-ai/sdk@0.8.23
  - @dawn-ai/sqlite-storage@0.8.23
  - @dawn-ai/workspace@0.8.23

## 0.8.22

### Patch Changes

- a530e70: Documentation only: this package gains a canonical API reference on dawnai.org
  and a concise npm entrypoint. No runtime behavior changed. (`dawn docs` also
  now discovers every registered detailed API page.)
- 8398c90: `BrowseQuery` grows a real query language, and `BrowsePage` grows a continuation.

  **Breaking for anyone who implements `MemoryStore` themselves.** `BrowsePage.continuation`
  is required, and `browse` must now honor `filters`, `namespace`, `orderBy` and `cursor`.
  Run `runMemoryStoreConformance` from `@dawn-ai/testing`: it is the definition of the new
  obligations, and it runs against SQLite in-process and against a real Postgres behind
  `DAWN_TEST_PGVECTOR=1`. Both bundled stores are updated.

  New on `BrowseQuery`:

  - `filters` — AND-combined normalized predicates, at most one per field and eight in
    total: `status`/`kind` (`in`/`notIn`), `content`
    (`contains`/`notContains`/`equals`/`notEquals`/`startsWith`/`endsWith`, case-insensitive
    substring — not LIKE, so `%` and `_` are literal), `namespace` (`equals`/`startsWith`,
    byte-exact), `confidence` (comparisons plus an inclusive `between`), and `updatedAt`
    (`onDay`/`beforeDay`/`afterDay`/`betweenDays` over UTC day buckets).
  - `namespace` — an EXACT namespace, distinct from the prefix. `namespacePrefix` keeps its
    byte-exact semantics and is now a sargable range instead of a `substr()` scan.
  - `orderBy` — up to three entries over a closed whitelist
    (`updatedAt`/`createdAt`/`confidence`/`namespace`/`kind`/`status`), always terminated by
    an `id` tie-break so every window is deterministic. Absent or empty is still
    `updated_at DESC`.
  - `cursor` — an opaque keyset continuation. It carries a fingerprint of the query that
    issued it, so replaying it against a different filter or sort is rejected rather than
    silently answering the wrong question.

  `BrowsePage.total` is now read from the same transaction snapshot as `records` (SQLite
  `BEGIN DEFERRED`, Postgres `REPEATABLE READ`), so a response can no longer report rows and
  a count from two different versions of the table. It remains the size of the whole
  matching set, never what is left after a cursor.

  `validateBrowseQuery` is exported (also from the pure `@dawn-ai/memory/browse` subpath,
  which never pulls `node:sqlite`). Both stores run it defensively and throw; the Inspector's
  list route runs it at the HTTP boundary and returns 400. An unknown enum value used to
  match zero rows and look like an empty dataset — now it is an error. `limit` is bounded to
  1..1000 at the HTTP boundary only; in-process callers such as the CLI's consolidation scan
  are unaffected.

  `@dawn-ai/core`'s structural mirror is now the named `BrowseQueryLike` / `BrowsePageLike`
  (plus `BrowseFilterLike` / `BrowseSortEntryLike`), compared directly by the contract-parity
  tripwire. The previous inline shape drifted silently because method parameters are checked
  bivariantly.

  Both backends gain an index on the global browse order (`updated_at DESC, id ASC`);
  Postgres also gains a C-collated namespace index so the prefix range is sargable there.

- 3c68800: **Correction: the edge quickstart named the wrong module manifest, and
  `providerPackages` is not exported from `@dawn-ai/cli/fetch`.**

  Two errata against the docs and changelog that shipped with the `hono` build
  target. `dawn docs` carries the fixes.

  - **The `@dawn-ai/cli/fetch` snippet under _Edge runtimes_ imported
    `./.dawn/build/modules.mjs`.** That is the `node` target's manifest: it reaches
    `node:path`, `node:url` and `@dawn-ai/cli/runtime`, which pulls in tsx and
    esbuild. Bundled the way `wrangler` bundles — browser platform, Workers export
    conditions — it fails on fourteen unresolved builtins, several of them bare
    (`fs`, `child_process`), so `nodejs_compat` would not have rescued it either.
    The snippet now names `modules.edge.mjs`, which is what the generated
    `app.mjs` already imported. A new ungated test reads that snippet out of the
    docs page and bundles it under those exact conditions, so the two cannot drift
    again; a negative control bundles the `node` manifest and requires it to fail.

  - **The same section said the fetch entry and the `hono` target could each be
    used "on its own".** `modules.edge.mjs` is emitted only by the `hono` target,
    so the fetch entry alone leaves you with no edge-safe manifest. The two are
    layered, not alternatives: enable `hono`, then compose the pieces it writes
    however you like. Hand-building the manifest remains possible via the exported
    `buildStaticRouteModule` and `DawnStaticModules`, and the docs now say so
    instead of implying the target is optional.

  - **The `0.8.21` changelog entry said `seedModelImporter` and `providerPackages`
    are re-exported from `@dawn-ai/cli/fetch`.** Only `seedModelImporter` is.
    `providerPackages` maps a provider id to its package name — a build-time
    lookup the `hono` target uses to generate the static import switch, and of no
    use to a runtime that needs real static imports rather than package names. It
    is staying where it is rather than being added to the edge entry to make the
    sentence true; it remains public from `@dawn-ai/langchain` for anyone writing
    an import map by hand. Published changelogs are not being rewritten — this is
    the correction.

- 908d690: Carry the model's tool-call ID from a tool execution into the capability
  stream: `StreamTransformerInput` gains an optional `toolCallId`, and the
  planning capability echoes it as `tool_call_id` on `plan_update`. Child
  capability events keep their subagent's tool-call ID internal. This is the
  correlation plumbing behind presenting built-in orchestration work once; the
  presentation change that consumes it ships in this same release.
- d42774e: **Breaking:** scenario files must default export `scenarios("<route>")` from
  `@dawn-ai/sdk/testing`. A plain default-exported array now throws
  `RunScenarioLoadError` at load; wrap the array in `scenarios("/route")` to
  migrate.

  Add route-scoped fluent `dawn test` scenarios with generated application-tool
  types, invocation-local in-process tool mocks, and declarative mock call
  assertions.

- Updated dependencies [bedad77]
- Updated dependencies [a530e70]
- Updated dependencies [3c68800]
- Updated dependencies [f317dd7]
- Updated dependencies [3c68800]
- Updated dependencies [d42774e]
- Updated dependencies [984c3ad]
- Updated dependencies [496b54c]
- Updated dependencies [67030fa]
- Updated dependencies [730b136]
  - @dawn-ai/permissions@0.8.22
  - @dawn-ai/workspace@0.8.22
  - @dawn-ai/sqlite-storage@0.8.22
  - @dawn-ai/sdk@0.8.22

## 0.8.21

### Patch Changes

- c2c19da: **Edge runtime: `process.env` reads no longer crash a worker.**

  `@dawn-ai/cli/fetch` links for Cloudflare workerd with no `node:` specifiers,
  which is why the emitted `wrangler.toml` omits `nodejs_compat` — and without
  that flag `process` is not defined, so a bare `process.env.X` is a
  `ReferenceError` rather than a quiet `undefined`. Six such reads were on the
  fetch graph. The worst sat in the openai model constructor, so it fired on the
  first turn of the app this target scaffolds.

  - New in `@dawn-ai/core`: `readRuntimeEnv(name)` and `seedRuntimeEnv(env)`.
    `readRuntimeEnv` consults `process.env` first and falls back to whatever an
    edge entry point seeded, so behavior under Node is unchanged. `seedRuntimeEnv`
    is re-exported from `@dawn-ai/cli/fetch` alongside `seedModelImporter`.
  - `OPENAI_BASE_URL` (in `createChatModel` and `openaiEmbedder`) reads through the
    seam rather than being guarded away. It is configuration, not debug output: a
    guard would have replaced a crash with a deployment whose base URL could not
    be set at all.
  - The `DAWN_DEBUG_MEMORY`, `DAWN_DEBUG_SUMMARIZATION`, `DAWN_DEBUG_INTERRUPTS`
    and `DAWN_DEBUG_CONSTRAINTS` reads use the same seam, so they stay off by
    default where there is no `process` and can still be switched on by seeding.
  - `test/fetch-entry-purity.test.ts` now gates Node-only globals, not just
    `node:` import edges — a bare global leaves no edge, which is why this class
    shipped past a green suite. The bundle is linked with each of `process`,
    `Buffer`, `global`, `__dirname`, `__filename` and `require` rewritten to a
    sentinel by esbuild's scope-aware `define`, so string literals, comments,
    property names and shadowed locals cannot produce a false hit. Dawn-owned code
    must reference none of them at all; the wider graph must contain no reference
    that lacks a `typeof` guard in the same statement.

- c2c19da: **New `hono` build target — a Dawn app that deploys to Cloudflare Workers.**

  `build: { targets: ["node", "hono"] }` makes `dawn build` emit an edge deploy
  alongside the usual ones: `.dawn/build/app.mjs` (a Hono app whose single
  catch-all hands every request to Dawn's web-standard fetch handler,
  `export default`ed — the shape Workers, Vercel and Bun all accept),
  `modules.edge.mjs` (the static module manifest, free of node builtins),
  `stores.mjs` (a per-request Postgres store factory), and a `wrangler.toml`
  scaffold at the app root. `wrangler deploy` is how you ship it; a gated CI lane
  boots those same artifacts under local workerd and shows them serving Agent
  Protocol and AG-UI with durable state in Postgres. No deploy to Cloudflare's
  platform has been exercised — see the caveats at the end of this note.

  The scaffold carries a bare `name` / `main` / `compatibility_date` and **no
  `nodejs_compat`**: the bundle links zero `node:` specifiers, so the flag would
  buy nothing, and setting it would mask a regression in the work that made the
  bundle node-free. A gated `edge-workerd` CI lane boots the emitted artifacts
  under real workerd — the same binary Cloudflare runs — with that `wrangler.toml`
  untouched, and drives four sequential AG-UI turns against Postgres over a
  `@neondatabase/serverless` WebSocket pool.

  The target is **opt-in and never a default**, because the edge serves a subset
  of Dawn rather than all of it.

  - **The stores are built per request, and that is not stylistic.** A pool held at
    module scope hands request N+1 an idle WebSocket bound to request N's dead I/O
    context; the request then hangs until workerd cancels it, in an alternating
    pattern that fails about half of all requests with nothing thrown. So
    `stores.mjs` builds the pool and all three stores inside the factory and ends
    the pool on dispose, with a module-scope flag recording that this isolate has
    already migrated so per-request instances do not re-run three migration
    transactions each time. That pool also gets an `'error'` listener:
    `@neondatabase/serverless` vendors `pg-pool` _and_ the `events` polyfill, so an
    idle client's failure re-emits on the pool and the shim throws when nothing is
    listening — the same uncaught-exception hazard node `pg` has, and one that
    `nodejs_compat` being off does nothing to remove. A per-request pool is still
    exposed: a client sits idle between every pair of store queries, and pg-pool's
    idle listener outlives `end()`.
  - **`requestStores`**, a new option on `createRuntimeFetchHandler`, is the seam
    that makes that possible: a `(request) => RequestStores` factory whose every
    field is optional and falls through to the boot-resolved store when omitted.
    `RequestStores` is exported from `@dawn-ai/cli/fetch`.
  - **The build fails, by name, on anything the edge cannot serve** — with the new
    `DAWN_E1005`, and reporting every offending feature at once rather than one
    build at a time: `sandbox`, `backends.filesystem`/`backends.exec`, a
    config-supplied `checkpointer` / `threadsStore` / `permissions.store` /
    `memory.store`, a `workspace/` directory, route skills, and route-level
    long-term memory. The store cases matter most: those handles cannot cross a
    build boundary, so before the gate the generated Postgres store quietly took
    their place. `dawn check` applies the identical gate whenever `hono` is a
    configured target.
  - **The provider import map is exhaustive or the build fails.** A bundler cannot
    follow a variable import specifier, so `app.mjs` emits a static `switch` over
    the model packages the app can reach; whatever is missing from it is missing
    from the bundle. A route that will not import, or an agent whose provider
    cannot be inferred, is therefore an error rather than a silently narrower map,
    and `summarization.model` is included.
  - **`dawn build` warns on stderr** when `@dawn-ai/cli`, `@dawn-ai/postgres-storage`,
    `@neondatabase/serverless` or `hono` is missing from the app's `package.json`.
    None of them is a dependency of `@dawn-ai/cli`, deliberately: the CLI does not
    import them, the app it generates does.
  - **Your config is inlined into `app.mjs` at build time**, minus every field that
    cannot survive a build boundary, rather than loaded from `dawn.config.ts` at
    runtime as the `node` target does. Keep secrets in bindings, not in config.

  Also new, both in service of the emitted entry: `seedModelImporter` and
  `providerPackages` from `@dawn-ai/langchain` (re-exported from
  `@dawn-ai/cli/fetch`), and `DAWN_E5301` on a runtime that reaches a store no
  layer supplied.

  Full walkthrough, the supported subset, and an explicit list of what the CI lane
  does **not** settle — no real Cloudflare deploy, Hyperdrive, production
  connection limits, per-query latency, cross-isolate cold starts, and the bundle
  size and startup CPU that `wrangler deploy` enforces and `wrangler dev --local`
  does not — are in the Deployment docs under Edge runtimes.

- c2c19da: fix(edge): resolve the `ctx.fs` filesystem backend at first use, not at route preparation

  `prepareRouteExecution` built the author-facing workspace handle (`ctx.fs`) for
  every route execution, and constructing it resolved a filesystem backend
  eagerly. On a runtime with no boot fallbacks and no `backends.filesystem` in
  config — i.e. every deployed `hono`-target worker — that threw during
  preparation, so every agent turn returned a 500 over a handle the turn never
  touched. A worker could not opt out: the emitted entry inlines only the
  serializable half of `dawn.config.ts`, and the edge capability gate rejects
  `backends.filesystem` because a live object cannot cross a build boundary.

  `createWorkspaceFs` now accepts a thunk for `backend` and resolves (and
  memoizes) it on the first filesystem operation, and the CLI runtime hands it
  one when — and only when — the runtime has no fallback to construct from. The
  failure is deferred, not defused: a route that genuinely reads the workspace
  still throws by name, at the operation that needed a filesystem, with the same
  message it raised before. The node lane is unchanged, backend included: it
  still resolves its process-shared `localFilesystem()` at preparation, since
  there the call cannot fail.

  The `workspaceRoot` guard in `createWorkspaceFs` stays eager — the root is
  known at construction time, so a host that passes a relative one hears about it
  immediately rather than on some later file operation.

- Updated dependencies [c2c19da]
- Updated dependencies [c2c19da]
  - @dawn-ai/sdk@0.8.21
  - @dawn-ai/permissions@0.8.21
  - @dawn-ai/workspace@0.8.21
  - @dawn-ai/sqlite-storage@0.8.21

## 0.8.20

### Patch Changes

- @dawn-ai/permissions@0.8.20
- @dawn-ai/sdk@0.8.20
- @dawn-ai/sqlite-storage@0.8.20
- @dawn-ai/workspace@0.8.20

## 0.8.19

### Patch Changes

- 9dde7c6: **New package `@dawn-ai/postgres-storage`** — a Postgres backend for all three
  of Dawn's durable runtime stores (deploy-anywhere B3, PR 2b). Dawn's defaults
  (`.dawn/checkpoints.sqlite`, `.dawn/threads.sqlite`, `.dawn/permissions.json`)
  assume one long-lived process with a writable disk; a multi-instance or
  ephemeral-filesystem deploy has neither.

  ```ts
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });

  export default config({
    checkpointer: postgresCheckpointer({ pool }),
    threadsStore: createPostgresThreadsStore({ pool }),
    permissions: {
      mode: "non-interactive",
      store: createPostgresPermissionsStore({ pool, mode: "non-interactive" }),
    },
  });
  ```

  - `postgresCheckpointer()` — a LangGraph `BaseCheckpointSaver`. Checkpoints,
    metadata, and pending-write values are stored as opaque `bytea`, matching the
    SQLite backend's BLOB; `jsonb` is deliberately not used, because it rejects a
    NUL byte (SQLSTATE `22P05`) and a lone surrogate (`22P02`), both of which
    reach checkpoints through normal tool output.
  - `createPostgresThreadsStore()` — the Agent Protocol threads store. Two
    behaviors differ from SQLite because Postgres has concurrent writers:
    `createThread` upserts instead of throwing on a duplicate id, and
    `updateMetadata` merges in one statement (`metadata || $1::jsonb`) so a
    concurrent patch cannot be lost.
  - `createPostgresPermissionsStore()` — runtime grants in a shared table rather
    than a per-process JSON file. `match()` is synchronous, so the store is a
    cache with async hydration and delegates the decision to the same
    `matchPermission` the file store uses.

  Any Postgres 14+ database works; no extensions are required. Migrations are
  lazy, memoized per process, and taken under a `pg_advisory_xact_lock`, so N
  instances cold-starting against a virgin database converge rather than racing.
  Options are shared across the three stores (`PostgresStoreOptions`) so one `pg`
  pool can serve all of them. Each store exposes `close()`; a store built from an
  injected pool deliberately does not end that pool, and the runtime handler's
  `close()` never touches stores — the app owns store teardown.

  `pg` opens a raw TCP socket, so these stores run on Node, Bun, and Vercel
  functions. Cloudflare Workers provides no raw TCP and would need Hyperdrive or
  an HTTP-based driver; no Workers configuration is verified here.

  **`@dawn-ai/core`: `DawnConfig.permissions.store`** — a new optional field for
  supplying a custom `PermissionsStore`, additive and defaulting to the existing
  file-backed store. A custom store owns its own mode and allow/deny lists: Dawn
  deliberately does not re-apply the sibling `permissions.mode` / `allow` / `deny`
  fields or the `DAWN_PERMISSIONS_MODE` env override on top of it, since
  re-wrapping would double-apply them. `@dawn-ai/cli` honors the field on both the
  HTTP and direct-call route paths.

  **`@dawn-ai/testing`: three store conformance kits** —
  `runCheckpointerConformance`, `runThreadsStoreConformance`, and
  `runPermissionsStoreConformance`. Each encodes the incumbent SQLite/file store's
  contract and runs against any implementation, so a new backend is held to the
  same behavior rather than to its own. Legitimate capability differences are
  declared with flags rather than asserted away.

  - @dawn-ai/permissions@0.8.19
  - @dawn-ai/sdk@0.8.19
  - @dawn-ai/sqlite-storage@0.8.19
  - @dawn-ai/workspace@0.8.19

## 0.8.18

### Patch Changes

- c6b08a9: Add keyed, parent-owned subagent delegation policies with fail-closed
  constraints and approval. Subagents now run as native resumable LangGraph
  subgraphs, and interrupt resume uses one complete multi-entry request envelope.

  This intentionally removes array-form subagent registration, tool policy on
  the internal `task` mechanism, and scalar interrupt resume. Confirm the fixed
  0.x patch release intent with Brian before release.

- Updated dependencies [c6b08a9]
  - @dawn-ai/sdk@0.8.18
  - @dawn-ai/permissions@0.8.18
  - @dawn-ai/workspace@0.8.18
  - @dawn-ai/sqlite-storage@0.8.18

## 0.8.17

### Patch Changes

- 713797f: Purge `node:` imports from the edge module graph (deploy-anywhere B3, PR 2a).

  A bundle built from `@dawn-ai/cli/fetch` now links **zero** `node:` specifiers —
  previously it linked 33 of them (including `node:fs` and `node:child_process`)
  via Dawn's own supporting packages. Because static imports resolve when a module
  graph is instantiated, those edges made the bundle require a `node:` shim layer
  (Cloudflare Workers with `nodejs_compat`) even though the injected request path
  never called them. The artifact is now runtime-agnostic, verified by an esbuild
  purity test that bundles on the `neutral` and `browser` platforms with no `node:`
  externals and asserts an empty graph, plus a negative control proving the check
  still fails against the CLI entry.

  **Node-only exports moved to `/node` subpaths.** They are unchanged in behavior;
  only the import specifier differs:

  - `@dawn-ai/core` → `@dawn-ai/core/node`: `discoverRoutes`, `findDawnApp`,
    `assertDawnRoutesDir`, `extractToolSchemasForRoute`, `extractToolTypesForRoute`,
    `registerTsxLoader`
  - `@dawn-ai/permissions` → `@dawn-ai/permissions/node`: `createPermissionsStore`
  - `@dawn-ai/workspace` → `@dawn-ai/workspace/node`: `localFilesystem`, `localExec`

  **New:** `@dawn-ai/sdk/pure` (pure path/hash helpers, parity-tested against
  `node:path`/`node:crypto`); `@dawn-ai/core` gains `registerConfigLoader` and the
  `DawnConfigLoader` type; `@dawn-ai/core/node` gains `registerNodeConfigLoader`,
  `loadDawnConfigUncached`, and `nodeLoadRouteDescription`. `CapabilityMarkerContext`
  gains optional `backendFactories` and `loadRouteDescription` — capability markers
  no longer reach for node implementations by static import, and throw a named error
  when a runtime supplies neither an instance nor a factory.

  **Behavior change:** `createWorkspaceFs` now requires an absolute, POSIX-normalized
  `workspaceRoot` and throws a named error otherwise. Previously a relative root
  silently resolved against `process.cwd()`. Every in-repo caller already passes an
  absolute path; the host lane canonicalizes before calling core. This is
  fail-closed — it cannot widen the workspace path jail, only reject earlier and
  more loudly.

- 7f4bce6: Memory distillation: `dawn memory consolidate` and `dawn memory reflect`.

  Two explicitly-invoked passes that compact accumulated memories. Neither runs
  automatically — nothing is wired into the runtime, a request, or the lazy
  retention pass.

  **`dawn memory consolidate`** groups active episodic records older than
  `consolidate.olderThanMs` (default 7 days) per (namespace, ISO week), spends one
  model call per batch, and writes a summary record (kind `episodic`, tagged
  `consolidated`, `data = { period, sourceCount, derivedFrom }`, `effectiveAt` at
  the window's end, no expiry by default). The summary is written FIRST and its
  sources superseded only afterwards, so a crash leaves a redundant summary rather
  than orphaned sources with nothing summarizing them. Each superseded source is
  additionally stamped with `consolidate.sourceTtlMs` (default 7 days) so the
  normal prune reaps it later — a superseded row is invisible to `recall` but still
  occupies a slot in the per-namespace episodic cap. Summaries are never
  re-consolidated (`data.derivedFrom` excludes them from every pass).

  **`dawn memory reflect`** derives durable insights per namespace from records
  newer than that namespace's watermark (the highest `data.coveredUntil` on its
  existing reflections), between `reflect.minNewRecords` (10) and
  `reflect.maxRecords` (100). Insights are written as **candidates by default**
  (`reflect.writes: "candidate" | "auto"`) — a model's generalization about your
  users gets a human read before `recall` can surface it. Approve them with
  `dawn memory approve` or the Inspector, exactly like any other candidate write.

  **Cron-safe.** Both commands share the flags
  `[--dry-run] [--namespace <prefix>] [--model <id>] [--provider <id>] [--max-batches <n>]`
  and are threshold-aware no-ops: below the thresholds they print one line, exit
  `0`, and never construct a model — so they never read an API key. `--dry-run`
  reports the full plan while making zero model calls, and `--max-batches`
  (default 5) bounds the spend of any single invocation. That makes
  `0 3 * * * cd /srv/app && npx dawn memory consolidate && npx dawn memory reflect`
  free on an idle app and safe on an app with no credentials configured.

  Configured under `memory.distill` in `dawn.config.ts` (`model` defaults to
  `gpt-5-mini`; `provider` is inferred from the model id, falling back to
  `openai`).

  **Distilled records are written to be findable.** Recall is keyword match, and a
  model asked to generalize writes an abstraction that names none of its sources
  ("earlier-week deployment windows are lower risk" for a batch about _griffin_) —
  which no realistic question retrieves, and for consolidation the sources that did
  carry the name are already superseded. Both distillation prompts now require the
  concrete entities (service and project names, ticket/error identifiers,
  filenames, people) to be carried through verbatim. Measured live, this is the
  difference between an insight that ranks first for "griffin deploys" and one that
  does not appear at all.

  **`recall` no longer invites guessed time windows.** The `since`/`until` schema
  descriptions now steer the model to relative offsets (`"-7d"`, resolved against
  the request clock) and state that it does not know today's date. A model asked
  "what did I work on last week?" would otherwise supply an absolute window from
  around its training cutoff — observed live: a 2026 store queried with
  `since: "2023-10-02"` — which matches nothing, silently, because an empty result
  is indistinguishable from an empty store.

  **Placeholder model output can never destroy history.** Both prompts end with
  their own schema example (`{"summary": "..."}`); a model that echoes it back
  returns a payload that is structurally valid and semantically empty. Written, that
  summary would then supersede the real episodes it claims to summarize — whose
  content is the only other copy. A summary or insight carrying no letter and no
  digit anywhere is now a parse failure, so the batch fails loudly and its sources
  stay active.

  **A zero-insight reflection pass still advances the watermark.** It persists one
  `superseded` sentinel (content `(no insights from this pass)`) carrying
  `coveredUntil`, invisible to `recall`. Without it, a namespace whose memories
  legitimately yield no durable insight was re-examined — and re-paid for — on
  every cron run, forever.

  **One failed source link can no longer split a batch.** A batch is the atom of
  idempotency (its summary id hashes its own source-id list), so each source's
  supersede/expiry pair is now isolated: a transient failure on one source leaves
  that source active and unstamped while the rest of the batch links normally,
  instead of leaving the survivors to form a different chunk — and a second
  overlapping summary — on the next run. The batch still reports as failed.
  `--max-batches 0` now reports the deferred work rather than claiming there is
  nothing to do.

  **`kind: "reflection"` is now accepted** by `defineMemory` and the generated
  `remember` tool, where it previously threw. Reflections are append-only, like
  episodic writes — a later insight never supersedes an earlier one. This is
  **additive, not breaking**: no existing app changes behavior and no action is
  required. `procedural` remains typed-but-unwired and still throws.

- 1a9ae7b: Support TypeScript 7 workspaces and generated apps, and move Dawn's Next.js applications
  to Next 16.3's experimental CLI type checker with `experimental.useTypeScriptCli`.

  Consolidate tool analysis in Core behind one compiler boundary and program, with shared
  projections for declarations, JSON Schema, and Vite Zod metadata. Core internally pins
  the exact TypeScript 6 compatibility wrapper and implementation until the native compiler
  API can be revisited for TypeScript 7.1. Generated JSON schemas now preserve mapped-type
  optionality and use a compiler-neutral fallback for collection intersections.

  Generate collision-safe Vite metadata bindings and remove the unsupported `extractJsDoc`
  and `extractParameterType` exports. Their removal is an intentional breaking change.

  Add permanent packed-consumer and exact-version post-publish verification for the
  TypeScript tooling packages.

- Updated dependencies [713797f]
  - @dawn-ai/sdk@0.8.17
  - @dawn-ai/permissions@0.8.17
  - @dawn-ai/workspace@0.8.17
  - @dawn-ai/sqlite-storage@0.8.17

## 0.8.16

### Patch Changes

- d845720: Runtime edge-readiness (deploy-anywhere B3, PR 1 of 3).

  New `@dawn-ai/cli/fetch` entry exposes the web-standard runtime with a module
  graph that contains none of Dawn's own filesystem, SQLite, or CLI code —
  enforced by an esbuild-metafile test that also pins the remaining upstream
  `node:` edges so the set can only shrink.

  `serveRuntime`/`startRuntimeServer`/`createRuntimeFetchHandler` now accept an
  injected checkpointer, threads store, permissions store, memory store,
  middleware, and a `DawnConfig` object (`seedDawnConfig`). With everything
  supplied, nothing reads `dawn.config.ts` or opens SQLite — including subagent
  turns, which previously rebuilt their own stores. On the injected path a
  missing store fails loudly at boot instead of silently falling back.

  Capability markers read through a new sync `MarkerFs` facade (node
  implementation behind `@dawn-ai/core/node`), the subagents descriptor map is
  derived from the static module manifest with no dynamic imports, the manifest
  now carries `src/middleware.ts`, and `@dawn-ai/memory` gained pure
  `./namespace` and `./reconcile` subpaths. Behavior with nothing injected is
  unchanged.

- 2da55fa: Require Node 24 (the active LTS) everywhere. npm 10 — bundled with Node 22 —
  cannot install Dawn's scaffold dependency graph (its resolver crashes), while
  Node 24's bundled npm ≥ 11 installs it correctly and ships `node:sqlite`
  unflagged. All packages now declare `engines.node >= 24`, `create-dawn-ai-app`
  refuses to scaffold on older Node with an actionable message, `dawn verify`'s
  runtime preflight enforces the same floor, and the `dawn build` node target
  uses a `node:24-slim` base. Scaffolded apps also no longer declare
  `@dawn-ai/core` as a direct dependency — nothing in a generated app imports it
  (it arrives transitively via the CLI and SDK).
- Updated dependencies [2da55fa]
  - @dawn-ai/permissions@0.8.16
  - @dawn-ai/sdk@0.8.16
  - @dawn-ai/sqlite-storage@0.8.16
  - @dawn-ai/workspace@0.8.16

## 0.8.15

### Patch Changes

- 029a2cf: Episodic memory: Dawn apps can now remember what happened. An opt-in runtime
  recorder (`memory.episodes.enabled`) writes one episode per agent run from the
  trace — input, outcome, tools used, duration — with TTL + per-namespace cap
  retention; routes can also author episodes via `defineMemory({ kind: "episodic" })`
  (append-only, never superseded). `recall` gains `since`/`until` time windows
  (ISO or relative like "-24h"); the Inspector gains a timeline view; `dawn memory
prune` runs retention manually.

  BREAKING: `MemoryStore` now requires `prune(opts)`; `search`/`browse` accept
  `since`/`until` and exclude expired rows when `now` is supplied. Custom stores
  must implement `prune` (`runMemoryStoreConformance` enforces the contract).

  - @dawn-ai/permissions@0.8.15
  - @dawn-ai/sdk@0.8.15
  - @dawn-ai/sqlite-storage@0.8.15
  - @dawn-ai/workspace@0.8.15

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

- 83e5153: Load the app once per process. `dawn.config.ts` is memoized per app root; the
  runtime passes its boot-resolved checkpointer, threads store, and permissions
  store into route execution instead of reconstructing them per request (three
  SQLite opens per turn eliminated); the memory store opens lazily on first use
  and is shared between the memory HTTP routes and the memory capability; route
  modules, tools, state, and route memory load once per route and are cached for
  the process lifetime, and the per-request route rediscovery is gone. In
  `dawn dev`, tool/state/reducer edits now restart the child runtime — fixing a
  stale-module bug where such edits silently did not apply (the previous
  re-import mechanism was a no-op under tsx) — and the restart log names the
  reason. Groundwork for build-time static wiring and the edge deploy targets.
  - @dawn-ai/permissions@0.8.14
  - @dawn-ai/sdk@0.8.14
  - @dawn-ai/sqlite-storage@0.8.14
  - @dawn-ai/workspace@0.8.14

## 0.8.13

### Patch Changes

- 18df470: Add a central `DAWN_Exxxx` error-code registry in `@dawn-ai/sdk` and surface
  codes on the failure channels. `CliError` now carries an optional `code` and the
  CLI prints `[CODE] See <docs>`; HTTP/SSE error bodies gain optional `code`/`docsUrl`;
  permission denials returned as tool results are prefixed with `[DAWN_E3001]`.
  The high-value families are wired (`dawn check` config errors, sandbox
  unavailable, permission denied, missing model provider / unknown model id, and
  tool-file shape errors), and a generated `/docs/errors` reference page is guarded
  against drift. Additive and backward-compatible.
- Updated dependencies [5bbd6e3]
- Updated dependencies [628d1c3]
- Updated dependencies [18df470]
  - @dawn-ai/sdk@0.8.13
  - @dawn-ai/permissions@0.8.13
  - @dawn-ai/sqlite-storage@0.8.13
  - @dawn-ai/workspace@0.8.13

## 0.8.12

### Patch Changes

- e413b05: Add a production serve path. `dawn build` now emits a Node/Docker target (a
  `server.mjs` over the Dawn runtime plus a hardened Dockerfile) alongside the existing
  LangSmith `langgraph.json`, selectable via `build.targets`. The new `dawn start`
  command serves the runtime on 0.0.0.0 (HOST/PORT configurable). This is the first
  server that runs the Dawn runtime in production, so a deployed app engages the
  execution sandbox and serves both Agent Protocol and AG-UI. The langgraphjs/LangSmith
  path does not run the runtime and does not engage the sandbox.
  - @dawn-ai/permissions@0.8.12
  - @dawn-ai/sdk@0.8.12
  - @dawn-ai/sqlite-storage@0.8.12
  - @dawn-ai/workspace@0.8.12

## 0.8.11

### Patch Changes

- @dawn-ai/permissions@0.8.11
- @dawn-ai/sdk@0.8.11
- @dawn-ai/sqlite-storage@0.8.11
- @dawn-ai/workspace@0.8.11

## 0.8.10

### Patch Changes

- @dawn-ai/permissions@0.8.10
- @dawn-ai/sdk@0.8.10
- @dawn-ai/sqlite-storage@0.8.10
- @dawn-ai/workspace@0.8.10

## 0.8.9

### Patch Changes

- d3d94af: Argument-level tool constraints: `agent({ tools: { constrain: { deployProd: (args, ctx) => … } } })` runs a per-tool predicate against the model's arguments at call time, returning allow / deny-with-reason / `{ approve: true }` (escalate to the HITL prompt). Predicates may be async and receive a read-only policy context; a throwing or off-contract predicate fails closed. The tool run context now also carries the live `threadId` + route params. `dawn check` validates `constrain` tool names and warns on `approve`/`constrain` overlap.
- 1dd2147: Opt-in vector/semantic recall for long-term memory. Enable with
  `memory: { vector: { embedder: openaiEmbedder() } }`: recall becomes hybrid —
  keyword (IDF) and vector (cosine) candidate lists fused co-equally by Reciprocal
  Rank Fusion, with a bounded recency/confidence second stage. Keyword recall is
  never dropped (dense retrieval is weak on exact IDs/codes/names), and default
  keyword-only recall is unchanged. Pluggable `Embedder` (`openaiEmbedder`,
  `fakeEmbedder`); embeddings stored as Float32 BLOBs in the existing node:sqlite
  store (zero new native deps), tagged by embedder id with graceful keyword-only
  fallback on model change. pgvector is a planned follow-up backend.
- Updated dependencies [d3d94af]
- Updated dependencies [628f0c1]
  - @dawn-ai/sdk@0.8.9
  - @dawn-ai/workspace@0.8.9
  - @dawn-ai/permissions@0.8.9
  - @dawn-ai/sqlite-storage@0.8.9

## 0.8.8

### Patch Changes

- dd02f56: New memory write-governance mode `writes: "ask"`: memory supersedes (belief contradictions) prompt a HITL Once/Always/Deny interrupt with old-vs-new detail; ADDs and idempotent updates flow silently; headless behaves as `auto`. New `kind: "memory"` permission interrupt, `gateMemorySupersede`, `suggestedMemoryPattern`, and a `dawn check` warning for the `ask` + `approve: ["remember"]` double-gate overlap.
- 5ccae68: Memory `remember`/`recall` tools now return the `{ result }` wrapper shape (like other capability tools) instead of a bare string. Previously the langchain bridge JSON-stringified their returns, so the agent saw quoted, backslash-escaped content — most visibly `recall`'s multi-line list arriving as one quoted string with literal `\n`. The wrapper makes the string the ToolMessage content verbatim.
- Updated dependencies [dd02f56]
- Updated dependencies [57e8cd9]
  - @dawn-ai/permissions@0.8.8
  - @dawn-ai/workspace@0.8.8
  - @dawn-ai/sdk@0.8.8
  - @dawn-ai/sqlite-storage@0.8.8

## 0.8.7

### Patch Changes

- 6a683c8: Smarter recall: long-term-memory `recall` now ranks results by IDF-weighted
  relevance blended with recency decay and stored confidence, instead of pure
  recency — a six-week-old fact that actually answers the query outranks
  yesterday's marginal match. Deterministic (no clock, no network, no new deps;
  same store + same query → same order), zero-config (tune via
  `DawnConfig.memory.recall` only if needed), and query-less searches (the
  injected index, `dawn memory list`) keep their recency order.
  - @dawn-ai/permissions@0.8.7
  - @dawn-ai/sdk@0.8.7
  - @dawn-ai/sqlite-storage@0.8.7
  - @dawn-ai/workspace@0.8.7

## 0.8.6

### Patch Changes

- 4ede7b8: Add an opt-in execution sandbox: a provider-agnostic `SandboxProvider` contract
  with a Docker reference (`dockerSandbox`), giving each conversation thread a
  hard-isolated workspace (filesystem + shell + network). Enable via
  `dawn.config.ts` `sandbox: { provider: dockerSandbox({ image }) }`; without it,
  behavior is unchanged. Adds a typed `config()` helper. When sandboxed, the
  materialized agent cache is bypassed so tools bind per-thread. Honest scope:
  Docker's boundary (not a microVM); `allow`-mode network denylist is best-effort
  in the Docker reference. New package `@dawn-ai/sandbox` (+ `@dawn-ai/sandbox/testing`
  `fakeSandbox` and a provider conformance kit).
- 1d51b75: Per-tool approval gating: `agent({ tools: { approve: ["deployProd"] } })` makes any named tool require a HITL permission prompt per call (`kind: "tool"` interrupt). Decisions persist name-level under the reserved `tool` key in `.dawn/permissions.json` (exact-name matching); pre-approve via `permissions.allow.tool`. `dawn check` validates `approve` names and warns on overlap with the internally-gated workspace tools, `deny`, and the unsupported `task` case.
- Updated dependencies [4ede7b8]
- Updated dependencies [1d51b75]
  - @dawn-ai/workspace@0.8.6
  - @dawn-ai/sdk@0.8.6
  - @dawn-ai/permissions@0.8.6
  - @dawn-ai/sqlite-storage@0.8.6

## 0.8.5

### Patch Changes

- f195096: Guard the route memory schema before use: a non-Zod `context.memory.schema` value now falls back to a permissive `data` shape for the `remember` tool instead of being cast and failing opaquely at tool-schema use time.
  - @dawn-ai/permissions@0.8.5
  - @dawn-ai/sdk@0.8.5
  - @dawn-ai/sqlite-storage@0.8.5
  - @dawn-ai/workspace@0.8.5

## 0.8.4

### Patch Changes

- 4e3e020: Fix long-term memory being unusable by real agents: the generated `remember`/`recall`
  tools now expose input schemas to the model. `remember.data` is the route's own
  `defineMemory()` zod schema (threaded through `MemoryContext.schema`), so the model
  knows exactly what to pass; previously both tools shipped without a schema, so a real
  model called them with empty/invalid args and every write was rejected by validation.
  Found by a live smoke test against a real model — the deterministic aimock suite
  couldn't catch it because it scripts exact tool arguments.
  - @dawn-ai/permissions@0.8.4
  - @dawn-ai/sdk@0.8.4
  - @dawn-ai/sqlite-storage@0.8.4
  - @dawn-ai/workspace@0.8.4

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
- 7339ded: Tool scoping: `agent({ tools: { allow, deny } })` restricts which tools a route's agent may call. `deny` revokes a tool; `allow` grants a withheld capability tool; deny wins.

  **Behavior change (pre-1.0):** subagents are now least-privilege by default — a subagent gets only its own route-local `tools/*.ts`; ambient capability tools (`writeFile`, `runBash`, `task`, `writeTodos`, `remember`/`recall`, …) are withheld unless named in `tools.allow`. A subagent that relied on inheriting these must add `tools: { allow: [...] }`. `dawn check` validates scope names. This scopes the tool surface, not execution (not a sandbox).

- Updated dependencies [2744a5c]
- Updated dependencies [7339ded]
  - @dawn-ai/sdk@0.8.3
  - @dawn-ai/permissions@0.8.3
  - @dawn-ai/sqlite-storage@0.8.3
  - @dawn-ai/workspace@0.8.3

## 0.8.2

### Patch Changes

- @dawn-ai/permissions@0.8.2
- @dawn-ai/sdk@0.8.2
- @dawn-ai/sqlite-storage@0.8.2
- @dawn-ai/workspace@0.8.2

## 0.8.1

### Patch Changes

- 89b2a73: Harden the workspace path jail against symlink escapes. `FilesystemBackend` gains a required `realPath(path, ctx)` method; `localFilesystem` implements it (resolving symlinks via the deepest existing ancestor so not-yet-created write targets work), and `createWorkspaceFs` canonicalizes both the candidate path and the workspace root before the permission gate. A symlink inside `workspace/` that points outside is now correctly gated instead of being silently classified as inside.

  **Action for custom `FilesystemBackend` implementations:** add a `realPath` method — return the path unchanged (`async (p) => p`) if your backend has no symlink semantics. (Shipped as a patch since `localFilesystem`, the only built-in backend, already implements it; custom backends are not expected at this 0.x stage.)

  **Behavior note:** allow rules for paths outside the workspace are now matched against the canonical (symlink-resolved) path. If your workspace or an allowed target lives under a symlink, express allow-rule paths in canonical form; rules written against a non-canonical alias will fail closed. (No effect when your paths contain no symlinks.)

- Updated dependencies [407303f]
- Updated dependencies [89b2a73]
  - @dawn-ai/sqlite-storage@0.8.1
  - @dawn-ai/workspace@0.8.1
  - @dawn-ai/permissions@0.8.1
  - @dawn-ai/sdk@0.8.1

## 0.8.0

### Patch Changes

- README refresh for GTM: SEO keyword pass, a Star/Docs/Discussions CTA band on the root and developer-facing package READMEs, doc links repointed to the live dawnai.org site, and READMEs added for previously-blank packages (`workspace`, `permissions`, `sqlite-storage`, `testing`, `evals`).
- Version realignment: all public Dawn packages now share a single version (`0.8.0`) and release together going forward.

## 0.7.0

### Minor Changes

- a38ff61: Sandboxed `ctx.fs` for route tools and workflow/graph entries. Tools and route entries now receive a `WorkspaceFs` handle (`readFile`, `readBinaryFile`, `writeFile`, `listDir`) that resolves paths against the route's `workspace/` directory and runs the same permission gate as the agent-facing workspace tools — no more dropping to `node:fs`. The permission gate is extracted to a shared core module; in execution contexts where interactive prompts can't appear (workflow/graph entries), outside-workspace access fails closed with guidance to add an allow rule.

### Patch Changes

- Updated dependencies [917a99f]
- Updated dependencies [a38ff61]
- Updated dependencies [fa8bdd4]
  - @dawn-ai/workspace@0.3.0
  - @dawn-ai/sdk@0.7.0
  - @dawn-ai/permissions@0.1.8
  - @dawn-ai/sqlite-storage@0.2.0

## 0.6.0

### Patch Changes

- @dawn-ai/sdk@0.6.0
- @dawn-ai/permissions@0.1.8
- @dawn-ai/sqlite-storage@0.2.0
- @dawn-ai/workspace@0.2.0

## 0.5.0

### Patch Changes

- @dawn-ai/sdk@0.5.0
- @dawn-ai/permissions@0.1.8
- @dawn-ai/sqlite-storage@0.2.0
- @dawn-ai/workspace@0.2.0

## 0.4.0

### Patch Changes

- @dawn-ai/sdk@0.4.0
- @dawn-ai/permissions@0.1.8
- @dawn-ai/sqlite-storage@0.2.0
- @dawn-ai/workspace@0.2.0

## 0.3.0

### Minor Changes

- 8133553: Add opt-in conversation summarization (Phase 3 sub-project 6b). When a thread's history exceeds a token threshold, the agent is fed a condensed view — a running summary of older turns plus the most recent turns verbatim — while the **full history stays intact in the checkpoint**. This is non-destructive: summarization runs as a LangGraph `preModelHook` that returns `llmInputMessages` for the turn only and never rewrites saved `messages`, so `GET /threads/:id/state`, resume, and restart always see the complete history (and there is no tool-call/result pairing hazard).

  Enable it in `dawn.config.ts`:

  ```ts
  export default {
    summarization: {
      enabled: true, // default false
      maxTokens: 12_000, // threshold over which older turns are summarized
      keepRecentTurns: 6, // most-recent turns kept verbatim
      // model defaults to the route's model
      // tokenCounter defaults to a lazy gpt-tokenizer (o200k_base) counter
      // summarize defaults to a built-in single-LLM-call running-summary fold
    },
  };
  ```

  Both the token counter and the summarizer are pluggable (`tokenCounter`, `summarize`). The running summary is cached in agent state and refreshed incrementally — each turn folds only the newly-aged messages, so cost stays bounded. The turn-boundary split is pairing-safe (a tool-call message is never separated from its results). When summarization is disabled (the default), behavior is unchanged and `gpt-tokenizer` is never loaded. If the summarizer call fails on a given turn, the agent falls back to the full history for that turn rather than failing the run.

- 027b1cc: Add tool-output offloading. When a tool returns output larger than `toolOutput.offloadThresholdChars` (default 40,000), the full payload is written to `workspace/tool-outputs/` and the in-context ToolMessage is replaced with a preview+pointer stub; the agent retrieves the full content with the existing `readFile` tool (which bypasses the size cap for `tool-outputs/` paths). Active automatically when a workspace exists. The directory is bounded by a size + TTL cap (defaults 256MB / 3h) with throttled evict-on-write and LRU-by-access eviction (readFile bumps mtime for tool-outputs/ files). Large content never enters message state, so there is no tool-call/result pairing hazard. Configurable via `dawn.config.ts` `toolOutput`. The `FilesystemBackend` interface gains optional `statFile`/`removeFile`/`touchFile`/`mkdir` methods and an optional per-call `maxBytes` override on `readFile`.
- d4efa2a: `@dawn-ai/core`: the workspace and AGENTS.md capabilities now activate relative to the **app root** instead of `process.cwd()`, so they work when an app is run from any working directory (e.g. in-process tests, embedded use). No behavior change under `dawn dev` (where cwd is the app root). `CapabilityMarkerContext` gained a required `appRoot: string` field — if you construct that type in a custom capability marker or its tests, add `appRoot`.

  Extend `@dawn-ai/testing` to cover the rest of Dawn's agent capabilities. `AgentRunResult` now captures interrupts, plan updates, subagent runs, and the composed system prompt (read from aimock's request journal via `AimockHandle.getRequests()`); `harness.resume({ decision })` drives HITL interrupt→resume flows. New matchers: `expectInterrupt`/`expectNoInterrupt`, `expectSubagent`, `expectPlan`, `expectSystemPrompt` (and `expectPlan().toHaveLength`, `expectSystemPrompt().toMatch`). Dawn's own chat/coordinator example apps are now dogfooded with in-process e2e for HITL permissions, subagents, planning, skills, and AGENTS.md memory. The dogfood surfaced and fixed a harness bug: gpt-5/reasoning routes send the system prompt under the `developer` role, which the system-prompt capture now recognizes. No framework changes — all capability events were already emitted by the runtime. CI now runs the `@dawn-ai/testing` package suite and the chat-example capability e2e (both were previously absent from the vitest workspace).

### Patch Changes

- 55b69f0: Fix tool-output offloading so retrieval tools are exempt. Previously the workspace `readFile` tool — the very tool the agent uses to read back an offloaded output — had its own (large) result offloaded again, replacing it with a second pointer stub. The agent could never see the retrieved content. Retrieval/inspection tools (`readFile`, `listDir`) are now never offloaded; the new `dawn.config.ts` `toolOutput.noOffloadTools` option adds further exemptions (merged with the always-exempt built-ins). Found by a live-API smoke test.
- 2e3bc8d: Fix tool-input schema extraction for standalone literal types. A single string-literal type (e.g. a discriminated-union discriminant like `by: "date"`) was not recognized as an enum (only multi-member literal unions were), so it fell through to object extraction and was misread as an object carrying `String.prototype` methods (`charAt`, `toString`, …). This produced a bogus schema that rejected the correct argument, breaking every discriminated/object-union tool parameter end-to-end. Standalone string/number/boolean literals now extract correctly, and object extraction is guarded to genuine object types. Found by a live-API smoke test.
- Updated dependencies [027b1cc]
  - @dawn-ai/workspace@0.2.0
  - @dawn-ai/sdk@0.3.0
  - @dawn-ai/permissions@0.1.8
  - @dawn-ai/sqlite-storage@0.2.0

## 0.2.0

### Minor Changes

- 17fa4aa: Configurable env loading for `dawn dev` and `dawn verify`. The env file is now resolved by precedence: `--env-file <path>` flag > `dawn.config.ts` `env` field > default `./.env`. Shell-exported variables still win over file contents.

  - New optional `DawnConfig.env` field (a path relative to the app root). Local-only — it does not affect the deploy artifact; `langgraph.json` env detection (`.env.example` → `.env`) is unchanged.
  - New `--env-file <path>` flag on `dawn dev` and `dawn verify`.
  - A shared `resolveEnvPath` resolver now backs both `dev` and `verify`, so they agree on which file they read.
  - `loadEnvFile(dir)` is refactored to `loadEnvFiles(absPaths)` with a back-compat wrapper retained; the LangSmith auto-trace and shell-wins behaviors are preserved.

  This unblocks monorepo apps: a nested app can set `env: "../../.env"` to load the workspace-root env file.

- cfc3e8c: Add Agent Protocol HTTP endpoints backed by a Dawn-native SQLite checkpointer (phase-3 sub-project 7).

  - New `@dawn-ai/sqlite-storage` package: `sqliteCheckpointer` (a `BaseCheckpointSaver` over Node's built-in `node:sqlite`, no native deps) and `createThreadsStore`. Requires Node 22.13+ (where `node:sqlite` is available without the `--experimental-sqlite` flag).
  - `dawn.config.ts` gains `checkpointer` and `threadsStore` fields — both pluggable, with SQLite-backed defaults at `.dawn/checkpoints.sqlite` and `.dawn/threads.sqlite`.
  - The dev server's HTTP layer is reshaped to the Agent Protocol: `POST /threads`, `GET`/`DELETE /threads/{id}`, `POST /threads/{id}/runs/stream`, `POST /threads/{id}/runs/wait`, `GET /threads/{id}/state`, `POST /threads/{id}/resume`. The legacy `POST /runs/stream` is removed.
  - Conversation state and permission interrupts now survive a server restart. `MemorySaver` is removed from `@dawn-ai/langchain`; the checkpointer is supplied by the caller. Permission resume is state-based (reads the parked interrupt from the checkpoint) and resolves the route durably from thread metadata.

- dd242ac: Add the `agents-md` built-in capability: Dawn now auto-injects `<workspace>/AGENTS.md` into every agent's system prompt under a `# Memory` heading on every model turn. Always-on (no opt-in marker). Preserves the feedback loop — the agent updates its memory via `writeFile` and the next turn sees the change automatically. Re-reads the file each turn (64 KiB cap; oversize, empty, or unreadable files render empty or a one-line notice).
- c777569: Support nested structures in tool input schemas: nested objects, arrays of objects, `Record<string,T>` maps, and object unions (arbitrary depth, capped at 8 levels). Previously any non-flat input type was silently coerced to `string` in both the generated JSON Schema and the runtime Zod schema. Schemas are emitted fully inlined (no `$ref`); `Record` maps and object unions are incompatible with provider strict mode (documented), which Dawn does not currently enable.
- 34e615b: Add the first phase-3 harness capability: planning. A `plan.md` file in a route directory now opts the agent into a built-in `write_todos` tool, a `todos` state channel, a Dawn-locked planning prompt fragment, and a `plan_update` SSE event. Introduces `CapabilityMarker` and `applyCapabilities` in `@dawn-ai/core` — the autowiring spine that all later phase-3 capabilities (skills, subagents, etc.) will reuse.
- 2ba0773: Add the phase-3 skills capability. A route with `src/app/<route>/skills/<name>/SKILL.md` files now exposes them to the agent via:

  - An always-on `# Skills` section in the system prompt listing each skill's name + description
  - A `readSkill({ name })` tool the agent calls to load a skill's full body on demand

  Each `SKILL.md` requires YAML frontmatter with `description`; `name` defaults to the directory name and can be overridden. The body lives in conversation history after `readSkill` returns it (not re-injected each turn) — matches the deepagents / Claude Code convention. Typegen includes `readSkill` in `RouteTools` when a route has skills. The chat example ships two seeded skills (`workspace-conventions`, `recover-from-failure`).

- affeb46: Capability tools can now mutate state channels via a Dawn-native `{result, state}` wrapped return shape — `result` becomes the agent-visible ToolMessage; `state` is a partial channel update applied via reducers. The langchain bridge translates this into a LangGraph `Command({update})` internally; capability authors don't import from `@langchain/langgraph`. Plain tool returns (anything not matching the strict wrapper shape) work unchanged.

  Planning's `write_todos` adopts the new shape, fixing the previously-documented re-emission loop: the `todos` state channel now actually reflects the agent's writes between turns, so the agent stops re-calling `write_todos` with the same content. The `plan_update` stream transformer also reads defensively from both legacy and Command-shaped tool outputs so the SSE event keeps firing.

### Patch Changes

- 82dd52f: Correct package README links and CLI/runtime examples, export the SDK reasoning type, and fix `dawn build` agent deployment entry generation.
- 8e02fe1: Move `@dawn-ai/sqlite-storage` from `peerDependencies` to `dependencies`. It backs the default SQLite checkpointer/threads store that `@dawn-ai/core` ships, so a direct dependency reflects the real relationship and avoids requiring consumers to install it separately.
- 12ee95f: Two fixes surfaced by live LLM smoke testing the chat example end-to-end:

  - **Planning `write_todos` now declares a real zod schema.** Previously the tool's `schema` field was undefined; the LangChain bridge fell back to `z.record(z.string(), z.unknown())`, which produced JSON Schema without `properties`. OpenAI strict-mode tool calling rejected the tool with `400 Invalid schema for function 'write_todos': object schema missing properties`. Now the planning marker exports an explicit zod schema for `{ todos: Array<{ content, status }> }`. Adds `zod` as a runtime dependency of `@dawn-ai/core`.
  - **`# Memory` block now includes orientation text.** The agents-md prompt fragment used to inject `# Memory\n\n<content>` only. With both planning and memory loaded, the model often called `listDir` and `readFile` to look at AGENTS.md even though Dawn had already injected its contents. The fragment now opens with a short paragraph telling the agent the block IS the memory file, re-rendered each turn, and that the way to update it is `writeFile`. Existing unit tests still pass — the `# Memory` heading and content substrings are unchanged.

- Updated dependencies [82dd52f]
- Updated dependencies [cfc3e8c]
- Updated dependencies [1005b3a]
- Updated dependencies [e8462db]
  - @dawn-ai/sdk@0.2.0
  - @dawn-ai/sqlite-storage@0.2.0
  - @dawn-ai/permissions@0.1.8
  - @dawn-ai/workspace@0.1.8

## 0.1.8

### Patch Changes

- Updated dependencies [8c63c1a]
  - @dawn-ai/sdk@0.1.8

## 0.1.7

### Patch Changes

- Updated dependencies [db635b1]
- Updated dependencies [db635b1]
- Updated dependencies [db635b1]
  - @dawn-ai/sdk@0.1.7

## 0.1.6

### Patch Changes

- @dawn-ai/sdk@0.1.6

## 0.1.5

### Patch Changes

- @dawn-ai/sdk@0.1.5

## 0.1.4

### Patch Changes

- @dawn-ai/sdk@0.1.4

## 0.1.3

### Patch Changes

- @dawn-ai/sdk@0.1.3

## 0.1.2

### Patch Changes

- @dawn-ai/sdk@0.1.2

## 0.1.0

### Minor Changes

- fbe7770: Add codegen wiring to dawn dev and build commands

  - `dawn typegen` now emits `.dawn/routes/<id>/tools.json` and `.dawn/routes/<id>/state.json` alongside the existing `.dawn/dawn.generated.d.ts`
  - `dawn dev` runs typegen on startup and re-runs on state.ts/tools changes (path-based watch routing with 100ms debounce)
  - `dawn build` runs typegen as a pre-step after route discovery
  - App template includes zod-based state.ts for stateful route scaffolding

## 0.0.2

### Patch Changes

- 5c18b2d: Fix workspace:\* protocol leaking into published package dependencies.
- Updated dependencies [5c18b2d]
  - @dawn-ai/sdk@0.0.2

## 0.0.1

### Patch Changes

- 0f32260: Normalize the public Dawn packages for publishing, including release metadata,
  packed artifact validation, and packaged template assets for `@dawn-ai/devkit`.

  Make `create-dawn-app` standalone by default so external scaffolds use release
  channel package specifiers, while keeping explicit internal monorepo scaffolding
  behind a guarded `--mode internal` path.

- Updated dependencies [0f32260]
  - @dawn-ai/sdk@0.0.1
