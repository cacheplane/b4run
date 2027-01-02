# @b4run/testing

## 0.15.21

### Patch Changes

- f18a394: Warn when `checkpointer` or `threadsStore` is set without `runtimeStorage`. `b4 dev`, `b4 start`, the built `server.mjs` and `b4 check` now name the setting, show the local SQLite file where the server saves new threads, and point to `runtimeStorage`. It is only a warning: apps keep starting, and `b4 run` does not print it. To keep threads on local disk without the warning, set `runtimeStorage` to `sqliteRuntimeStorage(appRoot)`. The in-process test harness does not print it.
- Updated dependencies [b737dcc]
- Updated dependencies [1bad7b4]
- Updated dependencies [f18a394]
- Updated dependencies [b737dcc]
- Updated dependencies [1bad7b4]
- Updated dependencies [f18a394]
- Updated dependencies [f18a394]
- Updated dependencies [f18a394]
- Updated dependencies [1bad7b4]
- Updated dependencies [b737dcc]
- Updated dependencies [f18a394]
- Updated dependencies [f18a394]
- Updated dependencies [f18a394]
  - @b4run/cli@0.15.21
  - @b4run/sdk@0.15.21
  - @b4run/core@0.15.21
  - @b4run/memory@0.15.21
  - @b4run/workspace@0.15.21

## 0.15.20

### Patch Changes

- Updated dependencies [ba6c566]
- Updated dependencies [582cc54]
- Updated dependencies [864f9ac]
- Updated dependencies [cd41ee2]
  - @b4run/cli@0.15.20
  - @b4run/sdk@0.15.20
  - @b4run/core@0.15.20
  - @b4run/memory@0.15.20
  - @b4run/workspace@0.15.20

## 0.15.19

### Patch Changes

- Updated dependencies [48bef64]
  - @b4run/cli@0.15.19
  - @b4run/core@0.15.19
  - @b4run/memory@0.15.19
  - @b4run/sdk@0.15.19
  - @b4run/workspace@0.15.19

## 0.15.18

### Patch Changes

- Updated dependencies [a581883]
- Updated dependencies [207b10a]
- Updated dependencies [66e266f]
  - @b4run/cli@0.15.18
  - @b4run/core@0.15.18
  - @b4run/memory@0.15.18
  - @b4run/sdk@0.15.18
  - @b4run/workspace@0.15.18

## 0.15.17

### Patch Changes

- Updated dependencies [03ff6b6]
- Updated dependencies [9c1c24c]
- Updated dependencies [77fa674]
- Updated dependencies [6c43f66]
- Updated dependencies [c21f1ac]
- Updated dependencies [00b7804]
- Updated dependencies [1116a13]
- Updated dependencies [d7405f0]
- Updated dependencies [4261aa8]
- Updated dependencies [d27b42c]
- Updated dependencies [cd24feb]
  - @b4run/cli@0.15.17
  - @b4run/memory@0.15.17
  - @b4run/core@0.15.17
  - @b4run/sdk@0.15.17
  - @b4run/workspace@0.15.17

## 0.15.16

### Patch Changes

- Updated dependencies [e0b4f0e]
- Updated dependencies [e0b4f0e]
  - @b4run/cli@0.15.16
  - @b4run/sdk@0.15.16
  - @b4run/core@0.15.16
  - @b4run/memory@0.15.16
  - @b4run/workspace@0.15.16

## 0.15.15

### Patch Changes

- Updated dependencies [991ac0c]
- Updated dependencies [991ac0c]
- Updated dependencies [e0ee8f8]
  - @b4run/sdk@0.15.15
  - @b4run/cli@0.15.15
  - @b4run/core@0.15.15
  - @b4run/memory@0.15.15
  - @b4run/workspace@0.15.15

## 0.15.14

### Patch Changes

- Updated dependencies [4e8a575]
  - @b4run/cli@0.15.14
  - @b4run/core@0.15.14
  - @b4run/memory@0.15.14
  - @b4run/sdk@0.15.14
  - @b4run/workspace@0.15.14

## 0.15.13

### Patch Changes

- @b4run/cli@0.15.13
- @b4run/core@0.15.13
- @b4run/memory@0.15.13
- @b4run/sdk@0.15.13
- @b4run/workspace@0.15.13

## 0.15.12

### Patch Changes

- Updated dependencies [65bae42]
  - @b4run/cli@0.15.12
  - @b4run/core@0.15.12
  - @b4run/memory@0.15.12
  - @b4run/sdk@0.15.12
  - @b4run/workspace@0.15.12

## 0.15.11

### Patch Changes

- Updated dependencies [9db7726]
  - @b4run/cli@0.15.11
  - @b4run/core@0.15.11
  - @b4run/memory@0.15.11
  - @b4run/sdk@0.15.11
  - @b4run/workspace@0.15.11

## 0.15.10

### Patch Changes

- Updated dependencies [6746ae4]
  - @b4run/sdk@0.15.10
  - @b4run/cli@0.15.10
  - @b4run/core@0.15.10
  - @b4run/memory@0.15.10
  - @b4run/workspace@0.15.10

## 0.15.9

### Patch Changes

- 306856d: Replace the previous thread-scoped HTTP dialect with standard Agent, Thread and Run resources, commands and durable SSE observation. Update consumers to discover native capabilities through Agent resources and control individual Runs by ID. Durable operations require a coordinated storage provider.
- Updated dependencies [9e18dc8]
- Updated dependencies [e500428]
- Updated dependencies [3e3dead]
- Updated dependencies [3200c51]
- Updated dependencies [9e18dc8]
- Updated dependencies [9e18dc8]
- Updated dependencies [9e18dc8]
- Updated dependencies [9e18dc8]
- Updated dependencies [9e18dc8]
- Updated dependencies [9e18dc8]
- Updated dependencies [9e18dc8]
- Updated dependencies [2362a3b]
- Updated dependencies [9e18dc8]
- Updated dependencies [9e18dc8]
- Updated dependencies [dd4271c]
- Updated dependencies [101bce1]
- Updated dependencies [9e18dc8]
- Updated dependencies [1bc3f4f]
- Updated dependencies [38ae88b]
- Updated dependencies [306856d]
- Updated dependencies [0877015]
- Updated dependencies [521c8ba]
- Updated dependencies [28e2847]
- Updated dependencies [4190d2a]
- Updated dependencies [63b2e05]
  - @b4run/cli@0.15.9
  - @b4run/core@0.15.9
  - @b4run/sdk@0.15.9
  - @b4run/memory@0.15.9
  - @b4run/workspace@0.15.9

## 0.15.8

### Patch Changes

- Updated dependencies [c8e0583]
  - @b4run/sdk@0.15.8
  - @b4run/cli@0.15.8
  - @b4run/core@0.15.8
  - @b4run/workspace@0.15.8
  - @b4run/memory@0.15.8

## 0.15.7

### Patch Changes

- Updated dependencies
  - @b4run/cli@0.15.7
  - @b4run/core@0.15.7
  - @b4run/memory@0.15.7
  - @b4run/sdk@0.15.7
  - @b4run/workspace@0.15.7

## 0.15.6

### Patch Changes

- Updated dependencies [5d471fb]
- Updated dependencies [09a33c0]
  - @b4run/cli@0.15.6
  - @b4run/sdk@0.15.6
  - @b4run/core@0.15.6
  - @b4run/workspace@0.15.6
  - @b4run/memory@0.15.6

## 0.15.5

### Patch Changes

- Updated dependencies [9e8e99e]
  - @b4run/sdk@0.15.5
  - @b4run/cli@0.15.5
  - @b4run/core@0.15.5
  - @b4run/workspace@0.15.5
  - @b4run/memory@0.15.5

## 0.15.4

### Patch Changes

- Updated dependencies [dec5fef]
- Updated dependencies [b8024a6]
  - @b4run/cli@0.15.4
  - @b4run/sdk@0.15.4
  - @b4run/core@0.15.4
  - @b4run/workspace@0.15.4
  - @b4run/memory@0.15.4

## 0.15.3

### Patch Changes

- @b4run/cli@0.15.3
- @b4run/core@0.15.3
- @b4run/memory@0.15.3
- @b4run/sdk@0.15.3
- @b4run/workspace@0.15.3

## 0.15.2

### Patch Changes

- 877b58f: Require patched Zod 4 releases in package, scaffold and example dependencies.
  Refresh body-parser and Undici resolutions and constrain private integration
  paths to patched Zod and MSAL versions, with downstream schema, authentication
  and CopilotKit compatibility coverage.
- Updated dependencies [877b58f]
  - @b4run/cli@0.15.2
  - @b4run/core@0.15.2
  - @b4run/sdk@0.15.2
  - @b4run/workspace@0.15.2
  - @b4run/memory@0.15.2

## 0.15.1

### Patch Changes

- Updated dependencies [d5b7efd]
  - @b4run/core@0.15.1
  - @b4run/cli@0.15.1
  - @b4run/memory@0.15.1
  - @b4run/sdk@0.15.1
  - @b4run/workspace@0.15.1

## 0.15.0

### Patch Changes

- Updated dependencies [6e1ab4a]
- Updated dependencies [4ee2f09]
- Updated dependencies [301bc87]
- Updated dependencies [a2d2ca3]
- Updated dependencies [3777065]
- Updated dependencies [bb8da42]
- Updated dependencies [af302f0]
- Updated dependencies [4054f36]
- Updated dependencies [319eec9]
  - @b4run/sdk@0.15.0
  - @b4run/cli@0.15.0
  - @b4run/core@0.15.0
  - @b4run/workspace@0.15.0
  - @b4run/memory@0.15.0

## 0.14.0

### Patch Changes

- c4238e1: The research template's web client renders media parts (images, audio, video, documents) in user messages and beside tool cards, shows a notice for each part the model did not receive (`b4.content_parts_dropped`), restores media when it hydrates a thread, and offers an image attachment when the route's capability document says its model takes images. The research server ships `renderChart`, a tool that returns a text summary and an inline SVG bar chart. `@b4run/testing`'s agent harness `run({ input })` accepts a list of content parts as well as a string.
- ed43d4f: Carry AG-UI 1.0 content parts to the model. A user message's `image`, `audio`, `video` and `document` parts — inline, by URL, or as a provider file handle — reach the route's model as LangChain content blocks; what the model cannot take (read from its LangChain profile) is dropped and announced, in the server log and on the stream as `CUSTOM` `b4.content_parts_dropped`, never refused: the `422` envelope rejection of media parts is gone. Tools may return `B4ContentPart[]` (new in `@b4run/sdk`), which travels as `TOOL_CALL_RESULT.content`. The Agent Protocol run endpoints now bound their bodies at the same 8 MiB as `/agui`. `B4Message.content` (`@b4run/ag-ui`), `UnwrappedToolResult.content` (`@b4run/langchain`) and `MiddlewareAfterMessage.content` (`@b4run/sdk`) widened from `string` to `string | readonly B4ContentPart[]`, and chain, graph and workflow routes now receive `messages[].content` as that part array whenever the client sent parts (previously flattened to text), so code that narrows on `string` must handle the array.
- 5caad96: **Breaking:** `agent()`'s `reasoning` is keyed by provider. `reasoning: { effort }` becomes `reasoning: { openai: { effort } }`; a flat `effort`, an unknown key, or a block for a provider the route does not resolve to now fails the route when its model is built (before, a misplaced setting was silently ignored — and the OpenAI effort itself never reached the request, because it was passed as the constructor field `reasoningEffort`, which `@langchain/openai` reads only per call). New controls make reasoning visible: `openai.summary: "auto" | "concise" | "detailed"` streams a reasoning summary (and moves the route to the Responses API); `anthropic.budgetTokens` enables extended thinking. The langchain adapter carries thinking and reasoning blocks as `reasoning` stream chunks; `@b4run/ag-ui` frames them as AG-UI 1.0 `REASONING_START` / `REASONING_MESSAGE_*` / `REASONING_END`, one span and one `role: "reasoning"` message per model invocation, every one closed before the run ends. `GET /agui/:routeId` advertises `reasoning: { supported: true, streaming: true, encrypted: false }` exactly when the route's config makes reasoning stream, `{ supported: false }` otherwise. `IdFactory` gains the `reasoning` and `reasoningSpan` kinds.

  `@b4run/testing`'s `finalMessage` now reads an assistant message whose `content` is a list of blocks (the OpenAI Responses API, Anthropic with tools bound), joining its `text` blocks; before, such a run reported an empty final message.

- 0cd999a: **Breaking (Agent Protocol stream):** a subagent's events now carry the same shapes as the root's. `subagent.message { chunk }` is replaced by `subagent.token { data, messageId }`; `subagent.tool_call` / `subagent.tool_result` carry `name` under the model's tool-call `id` instead of `tool` under an execution run id; new `subagent.reasoning`, `subagent.message_end` and `subagent.tool_call_args`; `subagent.start` gains `parent_call_id` (nested children) and `description`. The langchain adapter announces a child's tool calls from its own model turn with the same per-owner bookkeeping root uses, the dev server's attach digest coalesces `subagent.token` per child invocation, `@b4run/testing` reads the new shapes, and `@b4run/ag-ui` consumes them at the activity boundary with no change on the AG-UI wire (the `SUBAGENT_*` presentation follows in the next release).
- bcfc8b8: An app can now declare one place that resolves who is calling: `src/auth.ts` default-exports `defineAuth({ authenticate })`. B4.run calls `authenticate` once per request, before middleware and the thread-access policy, and passes the result to middleware and the thread-access policy as `req.principal` and to every tool as `ctx.principal`. A principal is any object with a string `id`. `undefined` makes the request anonymous, `reject(...)` answers it before any endpoint runs, and a throw or malformed result fails it with a 500.

  `b4 typegen` declares the type `authenticate` resolves to on `B4Register`, so `ctx.principal` is typed. The node and web build targets carry `src/auth.ts` in their build, and the `langsmith` target refuses an app that has one. An auth file that does not default-export `defineAuth` fails the boot with `B4_E3005`. The harness takes a `principal` option, and `createAgentProtocolInjector` takes `auth`.

  **Breaking:** `ThreadAccessRequest.headers` is removed. A thread-access policy that read identity from headers must move that read into `src/auth.ts` and use `req.principal`. The `basic` and `navlog` templates are migrated, and the `navlog` template no longer ships `src/middleware.ts`.

- 88066cb: `b4 eval --record` and `getRecordedFixtures()` record a route that dispatches subagents in parallel so that it replays deterministically. Record mode now sends every call upstream instead of answering a call with an earlier recording from the same run. It also waits for the last call of a run to be recorded before returning, so a recording no longer loses its final turn. Each recorded response is paired with the request that produced it, whatever order the calls completed in. Each fixture is keyed on its own request: `turnIndex` is its position within its own agent run, and `userMessage` is the request's latest user message. A fixture that would also match another call's request gets a `toolName` or `toolCallId` key, and a recording that cannot be told apart is refused.
- Updated dependencies [b006a95]
- Updated dependencies [d0bb6a1]
- Updated dependencies [c8b0675]
- Updated dependencies [e6cfa3d]
- Updated dependencies [29acd56]
- Updated dependencies [1180d4c]
- Updated dependencies [52b19ec]
- Updated dependencies [6b7f152]
- Updated dependencies [2c33a3f]
- Updated dependencies [ed43d4f]
- Updated dependencies [2d07889]
- Updated dependencies [5caad96]
- Updated dependencies [0cd999a]
- Updated dependencies [0b33206]
- Updated dependencies [61e5922]
- Updated dependencies [b25fc3b]
- Updated dependencies [b61e133]
- Updated dependencies [0231fb5]
- Updated dependencies [fd0c456]
- Updated dependencies [861f84a]
- Updated dependencies [00b85cf]
- Updated dependencies [03fb4e6]
- Updated dependencies [fc59949]
- Updated dependencies [bcfc8b8]
- Updated dependencies [936b7bf]
- Updated dependencies [936b7bf]
- Updated dependencies [73c9289]
- Updated dependencies [e9bfd30]
- Updated dependencies [91726d5]
- Updated dependencies [bbd4a0c]
- Updated dependencies [9547137]
- Updated dependencies [18bc4fd]
- Updated dependencies [bbc7871]
- Updated dependencies [d45b2dc]
- Updated dependencies [b1ae324]
  - @b4run/cli@0.14.0
  - @b4run/core@0.14.0
  - @b4run/sdk@0.14.0
  - @b4run/workspace@0.14.0
  - @b4run/memory@0.14.0

## 0.13.1

### Patch Changes

- Updated dependencies [f9350c4]
- Updated dependencies [0c76234]
- Updated dependencies [216befd]
- Updated dependencies [a683816]
- Updated dependencies [17f16ea]
- Updated dependencies [3b1be6e]
- Updated dependencies [c7282f4]
- Updated dependencies [b0605d7]
  - @b4run/sdk@0.13.1
  - @b4run/cli@0.13.1
  - @b4run/core@0.13.1
  - @b4run/workspace@0.13.1
  - @b4run/memory@0.13.1

## 0.13.0

### Patch Changes

- 81021b2: `@b4run/testing` now depends on `@copilotkit/aimock` `^1.43.0` (was `^1.37.4`, resolving to 1.38.0). Recording over the OpenAI Responses API now keeps tool calls. Before, a turn that only called a tool was recorded as an empty assistant message with the call dropped. Recorded fixtures now also carry the upstream's token `usage`, so a replay reports the recorded counts instead of a length-based estimate. Re-recording an existing tape therefore adds a `usage` field to each response.
- 1f335b1: `createAgentHarness` and `defineEval` accept a `responseSchema`: the JSON Schema a Hashbrown client sends as `hashbrown.responseSchema`. The harness binds it on the root model exactly as the server does for an AG-UI run, with the same validation and provider-facing name. Scripted, live and recorded runs then send the model the same `response_format` production sends. Before, a recording made through the harness ran unconstrained, so it could capture replies production never produces, such as an empty final message. A route or provider that cannot constrain its output fails the run instead of running unconstrained. `@b4run/cli/runtime` now exports `readResponseFormat`, the server's parser for that field.
- 90b68be: Recording now fails at record time when replay would reject the recording. Previously `getRecordedFixtures()` returned whatever aimock captured, while replay loads fixtures through aimock's validator. A turn whose assistant message came back empty therefore produced a tape that the next replay refused with `content is empty string`. `getRecordedFixtures()` now applies the same validation and throws an error naming each rejected turn and its user message, with the likely causes. `b4 eval --record` reports it as `Refused to record <eval> › <case>` with exit code 2 and does not write that case's fixture file. If the run's answer is a tool call, `returnDirect` on that tool ends the run on its result, so no empty closing turn is recorded.
- 79c5f63: Hand a thread its workspace at creation. `sandbox.stagedWorkspaces` serves `PUT /workspace/sources/:digest` (a content-addressed `SourceBundle` upload, verified against its digest, one at a time per process with `429 upload_in_flight` to a second, within `uploadTimeoutMs`, default 120 s, `408` past it, and within `maxStagedBytes`, default 1 GiB, `507` past it) and accepts `workspace: { sourceDigest, environmentLinks?, baseline? }` on `POST /threads`, which may name only an uploaded source (never one an admission stored for another thread) and is checked against the upload's recorded file paths without re-reading its bytes; the app's resolver (`sandbox.thread`, or a function `sandbox.workspace`) receives it as `thread.staged` at the thread's first admission, and sources nothing references are reclaimed after `retentionMs` (default 24 hours), at boot and before each upload. The option needs a resolver and a thread-access policy; `b4 check`, `b4 build` and boot refuse it otherwise.

  Behaviour changes:

  - **`ThreadAccessRequest.requestedWorkspace` is a new required field** (`ThreadAccessRequestedWorkspace | undefined`, exported from `@b4run/sdk`): `{ sourceDigest }` on the new `workspace.source.put` operation (a `create` with no thread) and the whole reference plus `uploadedBy` on a `thread.create` that names a workspace, `undefined` everywhere else. A stamp a policy returns on `workspace.source.put` is kept as the upload's uploader and handed back in `uploadedBy`, so a policy can require a caller to choose only what it uploaded. Code that builds a `ThreadAccessRequest` by hand needs `requestedWorkspace: undefined`; `@b4run/testing`'s `createThreadAccessHarness` accepts it on a check. `ThreadOperation` gains `"workspace.source.put"`, so an exhaustive `switch` over it needs a case. Enabling `stagedWorkspaces` means auditing the policy's `create` handler.
  - **`POST /threads` refuses a `workspace` field it will not serve** (`400 workspace_not_accepted`, after the policy's decision) instead of ignoring it, in every app. In an app with `stagedWorkspaces` it also refuses a body over 1 MiB (`413 payload_too_large`, after a policy that refuses the caller has answered), and runs at most four creates naming a workspace at once (`429 workspace_create_in_flight`); every other app reads its create body as before.
  - **`DELETE /threads/:thread_id`** forgets the thread's staged workspace before its row, and boot forgets the staged workspace of any thread whose row is gone.

- Updated dependencies [f2ee6cf]
- Updated dependencies [1f335b1]
- Updated dependencies [c301d77]
- Updated dependencies [5260ecb]
- Updated dependencies [3b489a5]
- Updated dependencies [0dd8fff]
- Updated dependencies [90b68be]
- Updated dependencies [1da86ae]
- Updated dependencies [79c5f63]
- Updated dependencies [0d06d72]
- Updated dependencies [fcf6d83]
  - @b4run/workspace@0.13.0
  - @b4run/cli@0.13.0
  - @b4run/sdk@0.13.0
  - @b4run/core@0.13.0
  - @b4run/memory@0.13.0

## 0.12.0

### Patch Changes

- Updated dependencies [ef4c901]
- Updated dependencies [7f81d24]
  - @b4run/core@0.12.0
  - @b4run/cli@0.12.0
  - @b4run/memory@0.12.0
  - @b4run/sdk@0.12.0
  - @b4run/workspace@0.12.0

## 0.11.2

### Patch Changes

- Updated dependencies
  - @b4run/cli@0.11.2
  - @b4run/core@0.11.2
  - @b4run/memory@0.11.2
  - @b4run/sdk@0.11.2
  - @b4run/workspace@0.11.2

## 0.11.1

### Patch Changes

- Updated dependencies [837bcfb]
- Updated dependencies [c282336]
  - @b4run/cli@0.11.1
  - @b4run/sdk@0.11.1
  - @b4run/core@0.11.1
  - @b4run/workspace@0.11.1
  - @b4run/memory@0.11.1

## 0.11.0

### Patch Changes

- a30db23: LangChain dependencies move to their current releases: `@langchain/core` 1.2.12, `@langchain/langgraph` 1.4.17, `@langchain/langgraph-checkpoint` 1.1.5, `@langchain/openai` 1.5.13, `@langchain/anthropic` 1.5.11, `@langchain/google-genai` 2.3.2, `@langchain/xai` 1.4.13 and `@langchain/openrouter` 0.4.13, with the peer ranges raised to match. The lockfile is deduplicated so that every workspace package resolves the same single copy of `@langchain/langgraph` and `@langchain/core`.
- Updated dependencies [a30db23]
- Updated dependencies [0093dea]
- Updated dependencies [54aa602]
  - @b4run/cli@0.11.0
  - @b4run/core@0.11.0
  - @b4run/memory@0.11.0
  - @b4run/sdk@0.11.0
  - @b4run/workspace@0.11.0

## 0.10.0

### Patch Changes

- Updated dependencies [1cadde8]
- Updated dependencies [71bccb3]
  - @b4run/cli@0.10.0
  - @b4run/workspace@0.10.0
  - @b4run/core@0.10.0
  - @b4run/memory@0.10.0
  - @b4run/sdk@0.10.0

## 0.9.0

### Patch Changes

- 67b18fe: `createAgentHarness` accepts a `middlewareContext` option — a value or a `(run) => context` function evaluated per `run()`/`resume()` — so tools that read `ctx.middleware` can be exercised in-process even though the harness bypasses `middleware.ts`. `defineEval` accepts the same field and `b4 eval` forwards it to the harness.
- 16ef75f: Emit a `tool_result` when a tool throws, so AG-UI clients see `TOOL_CALL_RESULT`.

  `@b4run/langchain`'s agent adapter mapped `on_tool_end` to a `tool_result`
  chunk and emitted nothing for a non-interrupt `on_tool_error`, so a client saw
  `TOOL_CALL_START`, `TOOL_CALL_ARGS` and `TOOL_CALL_END` for a failing tool and
  never a `TOOL_CALL_RESULT`; the error ToolMessage LangGraph hands the model
  appeared only inside `RUN_FINISHED.result.messages`. The adapter now holds a
  thrown root execution and resolves it from the `status: "error"` ToolMessage
  the tool node appends for the model, emitting a `tool_result` keyed by the same
  tool-call id whose `output` is that ToolMessage — serialized exactly like a
  successful result. `interrupt()` throws are unaffected.

  `@b4run/testing`'s `collectRunResult` now builds `run.toolResults` from the
  streamed `tool_result` chunks (reading a ToolMessage, a Command's ToolMessage,
  or a plain output), so a thrown tool is marked `isError` without reading the
  final messages; a stream that carried no tool results still falls back to
  `deriveToolResults` over the final messages.

- Updated dependencies [7c9627f]
- Updated dependencies [67b18fe]
- Updated dependencies [516c038]
- Updated dependencies [6a59e00]
- Updated dependencies [7410154]
- Updated dependencies [9927409]
  - @b4run/cli@0.9.0
  - @b4run/sdk@0.9.0
  - @b4run/workspace@0.9.0
  - @b4run/core@0.9.0
  - @b4run/memory@0.9.0

## 0.8.36

### Patch Changes

- Updated dependencies [6d16bb1]
  - @b4run/cli@0.8.36
  - @b4run/core@0.8.36
  - @b4run/memory@0.8.36
  - @b4run/sdk@0.8.36
  - @b4run/workspace@0.8.36

## 0.8.35

### Patch Changes

- Updated dependencies [89a5958]
- Updated dependencies [814f4f9]
- Updated dependencies [89a5958]
- Updated dependencies [f20ba3b]
- Updated dependencies [c9a4d87]
- Updated dependencies [4b1b398]
- Updated dependencies [03be72b]
- Updated dependencies [80aa142]
- Updated dependencies [b090ad4]
- Updated dependencies [5a38599]
- Updated dependencies [12726b4]
- Updated dependencies [0aa4d42]
- Updated dependencies [1456422]
- Updated dependencies [765e6e1]
- Updated dependencies [0429cec]
- Updated dependencies [acfc786]
- Updated dependencies [10a6cbb]
- Updated dependencies [3f32ad8]
  - @b4run/workspace@0.8.35
  - @b4run/sdk@0.8.35
  - @b4run/core@0.8.35
  - @b4run/cli@0.8.35
  - @b4run/memory@0.8.35

## 0.8.34

### Patch Changes

- @b4run/cli@0.8.34
- @b4run/core@0.8.34
- @b4run/memory@0.8.34
- @b4run/sdk@0.8.34
- @b4run/workspace@0.8.34

## 0.8.33

### Patch Changes

- Updated dependencies [a239527]
  - @b4run/cli@0.8.33
  - @b4run/core@0.8.33
  - @b4run/memory@0.8.33
  - @b4run/sdk@0.8.33
  - @b4run/workspace@0.8.33

## 0.8.32

### Patch Changes

- 0003db2: Add provider-owned managed workspaces with immutable source capture, durable installation ownership and associations, resumable creation/deletion, and incarnation-scoped compute sessions. Node builds retain verified source artifacts; tools receive permission-bound initial bytes and workspace provenance. Docker implements managed preparation and recovery. Add file metadata and binary reads, disposable workspace execution, and isolated test-harness cleanup. Migrate the code-fixer example to ordinary author tools with independently verified, approval-bound candidate export.
- Updated dependencies [0003db2]
- Updated dependencies [9e3c42e]
- Updated dependencies [0003db2]
- Updated dependencies [0003db2]
  - @b4run/workspace@0.8.32
  - @b4run/sdk@0.8.32
  - @b4run/core@0.8.32
  - @b4run/cli@0.8.32
  - @b4run/memory@0.8.32

## 0.8.31

### Patch Changes

- @b4run/cli@0.8.31
- @b4run/core@0.8.31
- @b4run/memory@0.8.31
- @b4run/sdk@0.8.31
- @b4run/workspace@0.8.31

## 0.8.30

### Patch Changes

- Updated dependencies [80a98ad]
- Updated dependencies [80a98ad]
- Updated dependencies [111d45c]
- Updated dependencies [18c7b61]
- Updated dependencies [6039fd2]
  - @b4run/cli@0.8.30
  - @b4run/sdk@0.8.30
  - @b4run/core@0.8.30
  - @b4run/workspace@0.8.30
  - @b4run/memory@0.8.30

## 0.8.29

### Patch Changes

- Updated dependencies [481489e]
  - @b4run/sdk@0.8.29
  - @b4run/cli@0.8.29
  - @b4run/core@0.8.29
  - @b4run/workspace@0.8.29
  - @b4run/memory@0.8.29

## 0.8.28

### Patch Changes

- Updated dependencies [39ceb2e]
  - @b4run/sdk@0.8.28
  - @b4run/cli@0.8.28
  - @b4run/core@0.8.28
  - @b4run/workspace@0.8.28
  - @b4run/memory@0.8.28

## 0.8.27

### Patch Changes

- Updated dependencies [b05b96d]
  - @b4run/sdk@0.8.27
  - @b4run/cli@0.8.27
  - @b4run/core@0.8.27
  - @b4run/workspace@0.8.27
  - @b4run/memory@0.8.27

## 0.8.26

### Patch Changes

- Updated dependencies [c7fd197]
  - @dawn-ai/cli@0.8.26
  - @dawn-ai/core@0.8.26
  - @dawn-ai/memory@0.8.26
  - @dawn-ai/sdk@0.8.26
  - @dawn-ai/workspace@0.8.26

## 0.8.25

### Patch Changes

- Updated dependencies [95901e7]
  - @dawn-ai/cli@0.8.25
  - @dawn-ai/core@0.8.25
  - @dawn-ai/memory@0.8.25
  - @dawn-ai/sdk@0.8.25
  - @dawn-ai/workspace@0.8.25

## 0.8.24

### Patch Changes

- Updated dependencies [7495d06]
  - @dawn-ai/cli@0.8.24
  - @dawn-ai/core@0.8.24
  - @dawn-ai/memory@0.8.24
  - @dawn-ai/sdk@0.8.24
  - @dawn-ai/workspace@0.8.24

## 0.8.23

### Patch Changes

- 7e62bb1: Refresh the GitHub and npm documentation surfaces, add package discovery
  metadata, and introduce reproducible product-loop media. No runtime API changed.
- Updated dependencies [21654e8]
- Updated dependencies [7e62bb1]
- Updated dependencies [47bf96b]
  - @dawn-ai/cli@0.8.23
  - @dawn-ai/core@0.8.23
  - @dawn-ai/memory@0.8.23
  - @dawn-ai/sdk@0.8.23
  - @dawn-ai/workspace@0.8.23

## 0.8.22

### Patch Changes

- a530e70: Documentation only: this package gains a canonical API reference on dawnai.org
  and a concise npm entrypoint. No runtime behavior changed. (`dawn docs` also
  now discovers every registered detailed API page.)
- 5c68311: Evaluate regular expression compilation and matching inside a fresh, time-bounded
  Node context, reject over-limit expression sources and matcher inputs, and make
  global and sticky expression matching deterministic across repeated calls.
- 3c68800: `BrowseQuery.status` and `.kind` now accept a set, not just one value.

  `browse({ status: ["candidate", "superseded"] })` matches any of them. A bare
  value behaves exactly as before, so every existing caller is unaffected.

  An **empty** set matches nothing rather than everything: "any of none" is false,
  and reading it as "unfiltered" would show every row to a caller that had just
  narrowed its filter to zero. Both backends implement it — sqlite via `IN (…)`,
  Postgres via `= ANY($n::text[])`, where an empty array is already false — and
  five new contract tests in `runMemoryStoreConformance` hold them to the same
  reading, including that `total` counts the whole matching set.

  The Inspector's list route accepts the filter repeated (`?status=a&status=b`).
  One bad value rejects the request rather than being silently dropped. A param
  that appears zero times is absent, not an empty set, so the empty-set rule is
  unreachable over HTTP.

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

- f5fae17: `runMemoryStoreConformance` now asserts that a composed browse filter (exact namespace +
  `status in` + `kind in` + `content contains`, ordered by `updatedAt desc`) returns a
  byte-exact ordered id list on every backend. The case covers rows that share an
  `updatedAt` stamp, so a store whose sort omits the id tie-break now fails conformance
  instead of passing on a window where the ambiguity happens not to surface.
- 3c68800: Wait for subprocess applications to finish terminating before `close()` or async disposal resolves.
- 3c68800: **Breaking for callers that passed it, though it had no effect:** remove the
  unsupported `mode` property from `createAgentHarness()` options — a call site
  that set it stops type-checking, and should simply drop the property. The
  harness remains the in-process testing API; use the existing
  `createAgentProtocolInjector()` or `createSubprocessApp()` factory when testing
  those execution boundaries.
- 984c3ad: Thread endpoints can now be authorized with a `src/thread-access.ts` policy.

  `defineThreadAccess` answers a different question from route middleware — may
  this caller create, read, mutate or destroy this thread — and is keyed on the
  thread object rather than on route identity, because a thread has no owning
  route. Five endpoints that previously ran no middleware at all are gated by it:
  `POST /threads`, `GET /threads/:thread_id`, `GET /threads/:thread_id/state`,
  `POST /threads/:thread_id/cancel` and `DELETE /threads/:thread_id`. A read
  denial answers the same 404 a genuine miss answers, so a policy cannot be used
  to enumerate thread ids, and a `delete` is authorized even when the row is
  missing so a 403 cannot confirm that a thread exists.

  The policy loader is fail-closed, unlike the middleware probe: a
  `thread-access.ts` that exists but cannot be imported or binds no usable policy
  fails the boot with `DAWN_E3003` rather than degrading to "no gate". An app with
  no policy file behaves exactly as before, and every boot logs which layer the
  policy came from, or that there is none.

  `dawn build` now fails with `DAWN_E1005` for the `langsmith` target while a
  policy file exists, because that runtime cannot carry the hook. The `node`,
  `hono` and `vercel` targets are unaffected: `node`'s emitted server probes the
  policy at boot, and the bundled web targets carry it in their static manifest.

  One behavior change applies with or without a policy: `POST /threads` drops the
  reserved `dawn:access` key from client-supplied `metadata`. That key holds the
  server-issued access stamp, so a client can never write one — including in an
  app that adopts a policy later.

  `POST /threads/:thread_id/cancel` now binds its cancel to the run the caller
  observed, so a cancel can no longer land on a later run of the same thread; when
  the observed run has already finished it answers the existing
  `409 no_run_in_flight`.

  `@dawn-ai/testing` gains `createThreadAccessHarness` for unit-testing a policy
  without booting a server, and `createAgentProtocolInjector` accepts a
  `threadAccess` policy.

  The run endpoints — `/runs/stream`, `/runs/wait`, `/resume` and `/agui` — plus
  `GET /threads/:thread_id/pending_interrupts` are gated on this policy too.

- 496b54c: Add `resuming` to `ThreadAccessRequest`: a required boolean that is `true` when
  the request carries a resume credential and will continue a parked turn. A
  policy that ignores it behaves the same for resumed and ordinary turns.

  A policy that wants resumes treated differently from ordinary turns — step-up
  auth, a second approver, extra logging — should check `req.resuming` rather than
  `req.operation`. Two endpoints resume, and only one of them says so in its
  operation: `POST /threads/{thread_id}/resume` reports `run.resume`, but a
  `POST /agui/{routeId}` carrying a `resume` array reports `run.agui`, exactly as
  an ordinary AG-UI turn does. The request body is the only thing that separates
  them, and a policy never sees it, so keying the rule on `operation` leaves every
  AG-UI resume ungoverned.

  `resuming` is `false` everywhere else and never absent, so no policy needs
  `?? false`. An endpoint that gates more than once for one request — the gate
  before its side effects, the mid-flight recheck, the implicit create's recheck —
  reports the same value at every site.

  `createThreadAccessHarness().check()` accepts an optional `resuming`, defaulting
  to `false`.

- 67030fa: Thread access now authorizes the run endpoints and the pending-interrupts read.

  Two things to know about the shipped surface.

  **`ThreadOperation` includes `"thread.pending_interrupts"`**, under
  `action: "read"`. An exhaustive `switch` or mapped type over the union must
  handle every member.

  **Ten endpoints are gated on the thread-access axis**, including
  `POST /threads/:id/runs/stream`, `/runs/wait`, `/resume`,
  `POST /agui/:routeId` and `GET /threads/:id/pending_interrupts`. The hazard to
  watch is a policy whose `fallback` returns a bare `{ allow: false }`, or denies
  any operation it does not recognize: it denies these endpoints too, where route
  middleware alone used to decide. Read your `fallback` before
  upgrading. A `run.*` operation on a thread that exists arrives under
  `action: "update"`; on a thread id with no row yet, `run.stream`, `run.wait` and
  `run.agui` arrive under `action: "create"` — see the companion note on stamping
  the implicit create, which lands in the same release. A policy that permits
  `update` for the thread's owner therefore needs one more decision than it did
  before: what its `create` handler should answer for a thread id the client
  picked. `run.resume` never creates and is always an `update`.

  These gates compose with route middleware as AND rather than replacing it;
  middleware still answers "may this caller run this route" and keeps doing the
  per-caller work it does today. An app with no policy file is unaffected.

  `POST /threads/:id/resume` and `GET /threads/:id/pending_interrupts` gate
  **before** middleware rather than after it, so on those two a caller who would
  have received a middleware `401` now receives a thread-access deny — a `403` on
  `/resume`, a `404` on `/pending_interrupts`. That is forced: both resolve the
  route identity middleware would authorize against out of the thread's own
  metadata, so gating after middleware would mean reading a thread the caller is
  not yet authorized to read. On `/resume` it also stops a denied caller taking
  the thread's resume claim, which was a denial of service against a parked turn
  that needed no credential, and reading the `400`/`409` codes as an oracle on a
  guessed `interruptId`/`resumeKey`. A `/pending_interrupts` deny returns the
  handler's own `404 thread_not_found`, indistinguishable from a genuine miss.

  `dawn build --target hono` and `--target vercel` bundle the policy into the
  static module manifest and run it on those runtimes exactly as `dawn dev` does.
  A build that saw a policy file stamps that fact into its entry point, and boot
  fails when such an entry point is paired with a manifest carrying no
  thread-access entry — a stale manifest would otherwise come up with every thread
  endpoint open and nothing to say so. `--target langsmith` refuses with
  `DAWN_E1005`, permanently: it materializes per-route graphs with no Dawn HTTP
  layer to run a policy in.

  `create-dawn-app` templates now carry a deny-by-default `src/thread-access.ts`
  and the shared `src/auth.ts` it imports, both as `.example` files that a rename
  activates. They ship inert because a deny-by-default policy denies every request
  from a caller the app cannot yet authenticate.

  `@dawn-ai/testing`'s `runThreadsStoreConformance` gains two cases, both
  properties the access stamp depends on: a `createThread` on an id that already
  exists never applies the caller's metadata, and `updateMetadata` leaves a
  top-level key its patch does not name intact. Custom `ThreadsStore`
  implementations should re-run the kit.

- Updated dependencies [b9381c4]
- Updated dependencies [6cce98d]
- Updated dependencies [3c68800]
- Updated dependencies [bedad77]
- Updated dependencies [a530e70]
- Updated dependencies [3c68800]
- Updated dependencies [3c68800]
- Updated dependencies [8398c90]
- Updated dependencies [2be1448]
- Updated dependencies [3c68800]
- Updated dependencies [3c68800]
- Updated dependencies [1ca14d3]
- Updated dependencies [f317dd7]
- Updated dependencies [908d690]
- Updated dependencies [81ebe73]
- Updated dependencies [3c68800]
- Updated dependencies [56d2758]
- Updated dependencies [d42774e]
- Updated dependencies [984c3ad]
- Updated dependencies [496b54c]
- Updated dependencies [67030fa]
- Updated dependencies [730b136]
- Updated dependencies [bcfd42c]
  - @dawn-ai/cli@0.8.22
  - @dawn-ai/workspace@0.8.22
  - @dawn-ai/core@0.8.22
  - @dawn-ai/memory@0.8.22
  - @dawn-ai/sdk@0.8.22

## 0.8.21

### Patch Changes

- Updated dependencies [c2c19da]
- Updated dependencies [c2c19da]
- Updated dependencies [c2c19da]
- Updated dependencies [c2c19da]
- Updated dependencies [c2c19da]
- Updated dependencies [c2c19da]
  - @dawn-ai/core@0.8.21
  - @dawn-ai/cli@0.8.21
  - @dawn-ai/sdk@0.8.21
  - @dawn-ai/workspace@0.8.21
  - @dawn-ai/memory@0.8.21

## 0.8.20

### Patch Changes

- @dawn-ai/cli@0.8.20
- @dawn-ai/core@0.8.20
- @dawn-ai/memory@0.8.20
- @dawn-ai/sdk@0.8.20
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

- Updated dependencies [251e1d5]
- Updated dependencies [aecb2e1]
- Updated dependencies [9dde7c6]
  - @dawn-ai/cli@0.8.19
  - @dawn-ai/core@0.8.19
  - @dawn-ai/memory@0.8.19
  - @dawn-ai/sdk@0.8.19
  - @dawn-ai/workspace@0.8.19

## 0.8.18

### Patch Changes

- c6b08a9: Add keyed, parent-owned subagent delegation policies with fail-closed
  constraints and approval. Subagents now run as native resumable LangGraph
  subgraphs, and interrupt resume uses one complete multi-entry request envelope.

  This intentionally removes array-form subagent registration, tool policy on
  the internal `task` mechanism, and scalar interrupt resume. Confirm the fixed
  0.x patch release intent with Brian before release.

- Updated dependencies [7088072]
- Updated dependencies [c6b08a9]
  - @dawn-ai/cli@0.8.18
  - @dawn-ai/sdk@0.8.18
  - @dawn-ai/core@0.8.18
  - @dawn-ai/workspace@0.8.18
  - @dawn-ai/memory@0.8.18

## 0.8.17

### Patch Changes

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

- Updated dependencies [713797f]
- Updated dependencies [7f4bce6]
- Updated dependencies [1a9ae7b]
  - @dawn-ai/cli@0.8.17
  - @dawn-ai/core@0.8.17
  - @dawn-ai/sdk@0.8.17
  - @dawn-ai/workspace@0.8.17
  - @dawn-ai/memory@0.8.17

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
- Updated dependencies [451c000]
- Updated dependencies [d845720]
- Updated dependencies [2da55fa]
  - @dawn-ai/cli@0.8.16
  - @dawn-ai/core@0.8.16
  - @dawn-ai/memory@0.8.16
  - @dawn-ai/sdk@0.8.16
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

- Updated dependencies [029a2cf]
- Updated dependencies [48dbddf]
  - @dawn-ai/memory@0.8.15
  - @dawn-ai/core@0.8.15
  - @dawn-ai/cli@0.8.15
  - @dawn-ai/sdk@0.8.15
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
- Updated dependencies [937be0f]
- Updated dependencies [83e5153]
  - @dawn-ai/memory@0.8.14
  - @dawn-ai/core@0.8.14
  - @dawn-ai/cli@0.8.14
  - @dawn-ai/sdk@0.8.14
  - @dawn-ai/workspace@0.8.14

## 0.8.13

### Patch Changes

- df54695: Internal refactor: the runtime server now runs on a transport-agnostic
  `(Request) => Promise<Response>` core (`createRuntimeFetchHandler`, exported from
  `@dawn-ai/cli/runtime`), with the Node listener reimplemented as a thin adapter
  over it. No behavior change — routes, status codes, headers, JSON error bodies,
  SSE framing, streaming incrementality, and shutdown/drain semantics are
  preserved (verified against the full suite unchanged plus new wire-parity
  tests). The `@dawn-ai/testing` Agent-Protocol harness now drives the fetch core
  directly (dropping `light-my-request`). This is the first step of the
  deploy-anywhere epic: edge build targets (Cloudflare Workers / Vercel / Hono)
  build on this core.
- Updated dependencies [20f0407]
- Updated dependencies [5bbd6e3]
- Updated dependencies [2b6be86]
- Updated dependencies [628d1c3]
- Updated dependencies [18df470]
- Updated dependencies [ee83a96]
- Updated dependencies [361a9ac]
- Updated dependencies [df54695]
  - @dawn-ai/cli@0.8.13
  - @dawn-ai/sdk@0.8.13
  - @dawn-ai/core@0.8.13
  - @dawn-ai/memory@0.8.13
  - @dawn-ai/workspace@0.8.13

## 0.8.12

### Patch Changes

- Updated dependencies [e413b05]
  - @dawn-ai/cli@0.8.12
  - @dawn-ai/core@0.8.12
  - @dawn-ai/memory@0.8.12
  - @dawn-ai/sdk@0.8.12
  - @dawn-ai/workspace@0.8.12

## 0.8.11

### Patch Changes

- Updated dependencies [f0261f1]
  - @dawn-ai/cli@0.8.11
  - @dawn-ai/core@0.8.11
  - @dawn-ai/memory@0.8.11
  - @dawn-ai/sdk@0.8.11
  - @dawn-ai/workspace@0.8.11

## 0.8.10

### Patch Changes

- Updated dependencies [e3c253b]
  - @dawn-ai/cli@0.8.10
  - @dawn-ai/core@0.8.10
  - @dawn-ai/memory@0.8.10
  - @dawn-ai/sdk@0.8.10
  - @dawn-ai/workspace@0.8.10

## 0.8.9

### Patch Changes

- ca9bc13: Add `@dawn-ai/memory-pgvector` — a Postgres + pgvector MemoryStore backend for
  production/multi-instance vector memory. Enable with
  `memory: { store: pgvectorMemoryStore({ connectionString, dimensions }) }`. HNSW
  (cosine) vector retrieval; reuses the exact same pure hybrid ranking (RRF +
  recency/confidence) as the default sqlite backend, so recall ordering is
  identical across backends. Adds a shared `runMemoryStoreConformance` kit
  (@dawn-ai/testing) run against both backends. Dimensions ≤2000 use `vector`,
  ≤4000 use `halfvec` (text-embedding-3-large); pgvectorscale/DiskANN and in-SQL
  RRF are deferred. Also pins `openaiEmbedder` to float embedding encoding
  (`encodingFormat: "float"`) — avoids a base64 decode interop quirk that could
  yield wrong embedding dimensionality against some proxies/mocks.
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
- Updated dependencies [ca9bc13]
- Updated dependencies [1dd2147]
  - @dawn-ai/sdk@0.8.9
  - @dawn-ai/core@0.8.9
  - @dawn-ai/cli@0.8.9
  - @dawn-ai/workspace@0.8.9
  - @dawn-ai/memory@0.8.9

## 0.8.8

### Patch Changes

- 6fb2b10: Improve the default scaffold and packaged external verification.

  The research scaffold now dogfoods reviewable memory and the Docker sandbox,
  shared scaffold tools can run through sandbox-aware workspace APIs, generated
  apps use pnpm 11 build policy in `pnpm-workspace.yaml`, and packaged scaffold
  tests install the current packed devkit templates instead of stale registry
  contents.

- Updated dependencies [6fb2b10]
- Updated dependencies [dd02f56]
- Updated dependencies [26780ab]
- Updated dependencies [5ccae68]
- Updated dependencies [57e8cd9]
  - @dawn-ai/cli@0.8.8
  - @dawn-ai/core@0.8.8
  - @dawn-ai/memory@0.8.8
  - @dawn-ai/workspace@0.8.8
  - @dawn-ai/sdk@0.8.8

## 0.8.7

### Patch Changes

- Updated dependencies [6a683c8]
  - @dawn-ai/memory@0.8.7
  - @dawn-ai/core@0.8.7
  - @dawn-ai/cli@0.8.7
  - @dawn-ai/sdk@0.8.7
  - @dawn-ai/workspace@0.8.7

## 0.8.6

### Patch Changes

- Updated dependencies [9d115de]
- Updated dependencies [4ede7b8]
- Updated dependencies [1d51b75]
  - @dawn-ai/cli@0.8.6
  - @dawn-ai/workspace@0.8.6
  - @dawn-ai/core@0.8.6
  - @dawn-ai/sdk@0.8.6
  - @dawn-ai/memory@0.8.6

## 0.8.5

### Patch Changes

- Updated dependencies [91d999c]
- Updated dependencies [f195096]
  - @dawn-ai/cli@0.8.5
  - @dawn-ai/core@0.8.5
  - @dawn-ai/memory@0.8.5
  - @dawn-ai/sdk@0.8.5
  - @dawn-ai/workspace@0.8.5

## 0.8.4

### Patch Changes

- Updated dependencies [f8c3a21]
- Updated dependencies [4e3e020]
  - @dawn-ai/cli@0.8.4
  - @dawn-ai/core@0.8.4
  - @dawn-ai/memory@0.8.4
  - @dawn-ai/sdk@0.8.4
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
  - @dawn-ai/memory@0.8.3
  - @dawn-ai/core@0.8.3
  - @dawn-ai/cli@0.8.3
  - @dawn-ai/sdk@0.8.3
  - @dawn-ai/workspace@0.8.3

## 0.8.2

### Patch Changes

- 5372180: Add `dawn eval --record`. Records replayable aimock fixtures from a real-model
  eval run into per-case sibling `<evalBasename>.<caseSlug>.fixtures.json` files,
  auto-loaded on a plain (replay) `dawn eval`. Inline `script()` fixtures stay
  authoritative (record skips those cases); the gate still applies during record
  but captured fixtures are flushed per-case before the verdict. New
  `@dawn-ai/testing` harness capability: `createAgentHarness({ record: true })` +
  `harness.getRecordedFixtures()`.
- f62b555: Consistent lifecycle API. Every harness/handle is now created with a `create*` factory and torn down with `close()` (plus `[Symbol.asyncDispose]`, so `await using` works everywhere). **Breaking renames:** `startAimock` → `createAimock` (type `AimockHandle` → `Aimock`, `.stop()` → `.close()`); `startSubprocessApp` → `createSubprocessApp` (`.stop()` → `.close()`); `injectAgentProtocol` → `createAgentProtocolInjector`. The `create*Harness` helpers and pure fixture functions are unchanged.
- 1241d21: Unit-test harnesses for tools, middleware, and the workspace. `createToolHarness(tool)` invokes a route tool against a real, temp-backed `ctx.fs` (reusable `invoke()` for cumulative-state assertions); `createMiddlewareHarness(mw)` exercises a `FilesystemMiddleware` over a temp `localFilesystem` and offers `assertForwardsAll()` to catch dropped backend methods; `createWorkspaceHarness()` is the shared temp-`WorkspaceFs` fixture, also usable to test `ctx.fs` code directly. All are async `create*Harness` factories with `.close()` and `[Symbol.asyncDispose]` (for `await using`), matching `createAgentHarness`. Adds `@dawn-ai/workspace` and `@dawn-ai/sdk` as peer dependencies.
- Updated dependencies [5372180]
  - @dawn-ai/cli@0.8.2
  - @dawn-ai/core@0.8.2
  - @dawn-ai/sdk@0.8.2
  - @dawn-ai/workspace@0.8.2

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
- Updated dependencies [407303f]
- Updated dependencies [89b2a73]
  - @dawn-ai/cli@0.8.1
  - @dawn-ai/core@0.8.1

## 0.8.0

### Patch Changes

- README refresh for GTM: SEO keyword pass, a Star/Docs/Discussions CTA band on the root and developer-facing package READMEs, doc links repointed to the live dawnai.org site, and READMEs added for previously-blank packages (`workspace`, `permissions`, `sqlite-storage`, `testing`, `evals`).
- Version realignment: all public Dawn packages now share a single version (`0.8.0`) and release together going forward. This package is renumbered down from its previous independent 5.x line; the old higher versions were removed from npm.

## 5.0.0

### Minor Changes

- 2be46a4: Add `expectToolSequence(run, names, opts?)` and `expectNoToolErrors(run)` matchers,
  plus a derived `toolResults` field on `AgentRunResult` (and a `deriveToolResults`
  helper). `expectToolSequence` asserts tool call order (subsequence by default,
  `{ strict: true }` for contiguous); `expectNoToolErrors` catches tools that
  returned an error result while correctly treating HITL permission interrupts as
  non-errors.

### Patch Changes

- Updated dependencies [9fd967f]
- Updated dependencies [a38ff61]
  - @dawn-ai/cli@0.7.0
  - @dawn-ai/core@0.7.0

## 4.0.0

### Patch Changes

- @dawn-ai/cli@0.6.0
- @dawn-ai/core@0.6.0

## 3.0.0

### Patch Changes

- Updated dependencies [b4a2295]
  - @dawn-ai/cli@0.5.0
  - @dawn-ai/core@0.5.0

## 2.0.0

### Patch Changes

- @dawn-ai/cli@0.4.0
- @dawn-ai/core@0.4.0

## 1.0.0

### Minor Changes

- b51de58: Add `@dawn-ai/testing` — a productized, aimock-backed package for writing deterministic, CI-safe tests of Dawn agents.

  The model is mocked at the HTTP wire via `@copilotkit/aimock`, so tests exercise the real agent loop, tool calls, streaming, state, offloading, and summarization without a live API key. Three layers, one package:

  - **In-process (default):** `createAgentHarness({ appRoot, route })` runs your route through Dawn's runtime; the fastest layer and the one most users reach for.
  - **http-inject:** `injectAgentProtocol({ appRoot })` drives the full Agent-Protocol request→response pipeline in-process via `light-my-request` (no port bound) — for framework/SSE coverage.
  - **subprocess:** `startSubprocessApp({ appRoot })` boots a real `dawn dev` — for restart/persistence scenarios.

  A fluent `script()` builder compiles multi-turn tool-call conversations to aimock fixtures (auto `turnIndex`/`hasToolResult`, fixed `tool_call_id`s), and `expect*` matchers assert agent behavior: `expectToolCalled().withArgs()`, `expectFinalMessage()`, `expectStreamedTokens()`, `expectState().field()`, `expectOffloaded()`. A local-only `record()` helper captures real interactions into fixtures (CI replays strict/read-only).

  `@dawn-ai/cli` gains a `@dawn-ai/cli/runtime` programmatic export subpath (`streamResolvedRoute`, `createRuntimeRegistry`, `runTypegen`, `createRuntimeRequestListener`, …) and `buildOffload` now resolves the workspace relative to the app root (no behavior change under `dawn dev`, where cwd is the app root).

  `@dawn-ai/langchain` fixes a bug where the streamed `tool_call` event carried `undefined` tool arguments — `on_tool_start` now reads `event.data.input` (the field LangChain populates with tool args), so stream consumers (e.g. UI tool-call displays) receive the real arguments.

  Dawn's own aimock e2e lane (SP5 union schema, SP6a tool-output offloading, conversation summarization) was migrated onto this package in-process, removing the per-test `pnpm pack` + install + dev-server boot.

- d4efa2a: `@dawn-ai/core`: the workspace and AGENTS.md capabilities now activate relative to the **app root** instead of `process.cwd()`, so they work when an app is run from any working directory (e.g. in-process tests, embedded use). No behavior change under `dawn dev` (where cwd is the app root). `CapabilityMarkerContext` gained a required `appRoot: string` field — if you construct that type in a custom capability marker or its tests, add `appRoot`.

  Extend `@dawn-ai/testing` to cover the rest of Dawn's agent capabilities. `AgentRunResult` now captures interrupts, plan updates, subagent runs, and the composed system prompt (read from aimock's request journal via `AimockHandle.getRequests()`); `harness.resume({ decision })` drives HITL interrupt→resume flows. New matchers: `expectInterrupt`/`expectNoInterrupt`, `expectSubagent`, `expectPlan`, `expectSystemPrompt` (and `expectPlan().toHaveLength`, `expectSystemPrompt().toMatch`). Dawn's own chat/coordinator example apps are now dogfooded with in-process e2e for HITL permissions, subagents, planning, skills, and AGENTS.md memory. The dogfood surfaced and fixed a harness bug: gpt-5/reasoning routes send the system prompt under the `developer` role, which the system-prompt capture now recognizes. No framework changes — all capability events were already emitted by the runtime. CI now runs the `@dawn-ai/testing` package suite and the chat-example capability e2e (both were previously absent from the vitest workspace).

- 64ca1c7: `@dawn-ai/testing`: close the fixture record→commit→replay loop with `loadFixtures(path)` / `writeFixtures(path, script()|FixtureSet)`, and add a gated live mode — `createAgentHarness({ live: true })` runs the real model via aimock proxy-record (real responses, with `run.systemPrompt` retained), requiring `OPENAI_API_KEY` and meant to be gated with `skipIf` (never in CI). Drift detection remains deferred to a future phase. (A `create-dawn-ai-app` scaffold sample test will follow once `@dawn-ai/testing` is published to npm.)

### Patch Changes

- Updated dependencies [b51de58]
- Updated dependencies [55b69f0]
- Updated dependencies [2e3bc8d]
- Updated dependencies [8133553]
- Updated dependencies [027b1cc]
- Updated dependencies [d4efa2a]
  - @dawn-ai/cli@0.3.0
  - @dawn-ai/core@0.3.0
