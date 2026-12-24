# Chat — canonical B4.run harness example

> **Status:** foundational harness primitives (filesystem + bash) plus the **planning**,
> **skills**, **subagents**, **workspace**, and **HITL permissions** capabilities.
> Pluggable backend implementations (in-memory, remote sandbox) are available — see
> `b4.config.ts`. Tool-output offloading is supported for workspace-backed routes,
> and conversation summarization is available as an opt-in config.

## What this shows

- B4.run route discovery and the `tools/` convention
- **Workspace capability** — when a route's working directory contains `workspace/`, B4.run
  auto-contributes `readFile`/`writeFile`/`editFile`/`listDir`/`runBash` tools wired through pluggable
  backends. The filesystem and exec backends default to local node:fs / child_process; swap
  them in `b4.config.ts` for in-memory storage, remote sandboxes, etc.
- `AGENTS.md` memory autoload — B4.run auto-injects `workspace/AGENTS.md` into the system prompt on every turn; the agent updates it via `writeFile`
- **Planning** — `plan.md` in the route directory opts the agent into the built-in
  `writeTodos` tool, a `todos` state channel, and a `plan_update` Agent Protocol stream
  event. The AG-UI adapter maps valid root updates to standard replacement
  `b4.plan` activity snapshots.
- **Skills** — `src/app/chat/skills/<name>/SKILL.md` files are auto-listed in
  the agent's system prompt (name + description). The agent calls
  `readSkill({ name })` to load a skill's full body on demand. Two example
  skills ship with the demo: `workspace-conventions` and `recover-from-failure`.
- **Subagents** — `/coordinator` dispatches to specialist subagents (`research`,
  `summarizer`) via an auto-generated `task({ subagent, input })` tool. Subagent runs
  bubble `subagent.*` Agent Protocol stream events with `call_id` correlation, and the
  AG-UI adapter presents them as AG-UI 1.0 `SUBAGENT_STARTED/FINISHED/ERROR` with the
  child's own text and tool calls tagged `subagentRunId` (`B4Activity` from
  `@b4run/ag-ui/react/copilotkit` nests the child's steps under the `task` call). The basic web client drives only
  `/chat` and does not expose `/coordinator`, so drive coordinator runs through Agent
  Protocol instead.
- **HITL permissions** — `b4.config.ts` seeds allow/deny lists for `runBash`. Unknown
  commands in interactive mode emit an interrupt; resume the thread with `once`, `always`,
  or `deny` to continue. See [Permissions](../../apps/web/content/docs/permissions.mdx)
  for the interrupt/resume flow.
- End-to-end streaming to a [CopilotKit](https://docs.copilotkit.ai) V2 web client over
  B4.run's AG-UI endpoint (`POST /agui/{routeId}`, see `@b4run/ag-ui`) for basic `/chat`
  messages. The browser uses CopilotKit's same-origin multi-route runtime under
  `/api/copilotkit/*`; the runtime's `B4HttpAgent` owns the server-to-server B4.run call. The
  client renders each turn's activity with `B4Activity` + `useB4ChatSlots`, shows a
  permission prompt as an approval card, and restores the thread after a reload.

## Model choice

This example uses `gpt-5` with `reasoning: { openai: { effort: "high", summary: "auto" } }`; the summary is what lets the web client show the model's reasoning as it streams. In live testing, smaller models (`gpt-5.4-mini`, `gpt-5-nano`) tend to ignore explicit tool-use directives and produce generic "what can I help you with?" responses on the first turn — they don't reliably exercise the planning + memory capabilities. `gpt-5` engages with tools and actually drives an agent loop. The tradeoff: each turn costs more.

If you swap to a smaller model, expect to do more prompt-engineering work to get tool calls to fire.

## Quickstart

Run these commands from the repository root:

```bash
cd examples/chat
cp server/.env.example server/.env   # add OPENAI_API_KEY
cp web/.env.example web/.env.local
pnpm install
pnpm dev
# open http://localhost:3000
```

## Layout

```
examples/chat/
├── server/                 # @b4-example/chat-server (B4.run routes)
│   ├── b4.config.ts      # appDir + optional backends config
│   ├── workspace/          # shared workspace (AGENTS.md lives here)
│   └── src/app/
│       ├── chat/                              # /chat route
│       │   ├── index.ts                       # agent({ model, systemPrompt })
│       │   ├── state.ts
│       │   ├── system-prompt.ts
│       │   ├── plan.md                        # presence enables planning
│       │   └── skills/                        # SKILL.md files per skill
│       └── coordinator/                       # /coordinator route + subagents
│           ├── index.ts
│           └── subagents/
│               ├── research/index.ts
│               └── summarizer/index.ts
└── web/                    # @b4-example/chat-web (CopilotKit v2 web client)
    └── app/
        ├── layout.tsx                 # imports @copilotkit/react-core/v2/styles.css
        ├── page.tsx                   # CopilotKit + CopilotSidebar
        └── api/copilotkit/[...path]/route.ts # V2 runtime + B4HttpAgent → B4.run /agui/%2Fchat%23agent
```

## Security caveats

**`runBash` executes shell commands on your machine with `cwd: workspace/` and a timeout.
This is NOT a sandbox.** Network calls, package installs, file ops outside `workspace/` via
shell expansion — all possible. Do not point untrusted users at this example.

## Current capability notes

- **HITL permission gating** is active in this demo. The example config pre-approves a
  few read-only shell commands and denies destructive patterns; any other `runBash`
  command pauses the run for a human decision in interactive mode. Path escapes outside
  `workspace/` are also permission-gated by the workspace capability. See
  [Permissions](../../apps/web/content/docs/permissions.mdx) and the
  [configuration reference](../../apps/web/content/docs/configuration.mdx#permissions).
  The basic web client renders the prompt as the activity kit's approval card (Allow
  once, Always allow, Deny); a denied command settles its step as "Denied".
- **Tool-output offloading** is supported by the runtime and is active whenever the app
  root has a `workspace/` directory. Large tool results are written under
  `workspace/tool-outputs/` and replaced in context with a preview plus a `readFile`
  handle. Tune thresholds and retention with the `toolOutput` config. See
  [Context Management](../../apps/web/content/docs/context-management.mdx#tool-output-offloading)
  and the [configuration reference](../../apps/web/content/docs/configuration.mdx#tooloutput).
- **Conversation summarization** is supported but opt-in. This example leaves it disabled
  by default; enable `summarization.enabled` in `b4.config.ts` when you want older
  message history compacted after a token threshold. See
  [Context Management](../../apps/web/content/docs/context-management.mdx#conversation-summarization)
  and the [configuration reference](../../apps/web/content/docs/configuration.mdx#summarization).

The remaining limitations are scoped to this example's surface, not missing runtime
capabilities:

- Nested-object tool inputs (e.g., `edit_file({ edits: [{ old, new }] })`) — typegen extension
- The web client only drives `/chat`; `/coordinator` is outside this basic
  client's UI.
