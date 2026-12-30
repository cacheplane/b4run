# Framework positioning

The source for claims about the B4 framework on `/framework`, in posts and in talks. Checked against the code and docs at 0.15.18 on 2026-12-29. If a sentence is not backed here or by a doc page, check it before using it.

## The reader

A TypeScript developer whose agent already works, usually hand-rolled on LangGraph.js, and who is outgrowing it. Tools, approvals, state, tests and deployment have piled up around the agent. They give the page about 30 seconds.

## The six messages, in order

1. **What it is.** B4 is the TypeScript framework for production agents.
2. **How it works.** An agent is a folder; files are features.
3. **It is open.** Built on LangGraph.js, served over Agent Protocol and AG-UI, MIT licensed.
4. **It fits your stack.** The models, clients, storage and targets it works with.
5. **It covers what you hand-rolled.** Seven capabilities, each shown with code or a film.
6. **You can start now.** A three-step quick start.

"Production agents" describes the purpose. B4 is pre-1.0 and its API is still changing, as `/docs/faq` says. Any answer about production readiness must say so.

## Approved claims

### Files

"A folder is a route. A file in `tools/` is a tool: its name, comment and type are what the model sees."

- Backed by `/docs/routes` and `/docs/tools`. The comment is the JSDoc comment above the default export.

### Guarded

"One line makes a tool ask first. The built-in file and shell tools can run in a per-thread sandbox on Docker or Kubernetes."

- Backed by `/docs/permissions`, `/docs/sandbox` and `/docs/sandbox/kubernetes`.
- `{ tool: "refundOrder", allowAlways: false }` asks on every call, offers only "Allow once" and "Deny", and never stores a standing approval. The short form, `"refundOrder"`, also offers "Always allow". Releases up to 0.15.18 wrongly offered and stored "Always allow" for the long form over Agent Protocol, so record films and screenshots on a later version.
- The sandbox is opt-in and needs the Node runtime. Tools you write still run in the app process.

### Durable

"Threads, checkpoints and approvals persist in SQLite or Postgres. A run waiting on a tool approval survives a server restart and resumes when you answer. Long-term memory is its own typed store."

- Backed by `/docs/persistence`, `/docs/mental-model` and `/docs/memory`.
- SQLite is the Node default and needs no setup. Postgres is configured. The restart must find the same stores: keep `.b4/` on durable disk, or use shared ones.
- The claim covers `agent()` routes. See "The restart claim" for its limits.

### Open protocols

"Run your agent with B4 and it is served over Agent Protocol and AG-UI, so clients that speak either one can drive it."

- Backed by `/docs/dev-server/agent-protocol` and `/docs/ag-ui`. Both are on by default in `b4 dev`, `b4 start` and the Node build; there is no switch to turn on.
- B4 targets Agent Protocol OpenAPI 0.1.6 and speaks AG-UI 1.0.
- On Hono and Vercel, the generated stores support AG-UI, but durable Agent Protocol operations return 503 without a coordinated storage provider. The LangSmith target runs LangGraph entries on that platform, without B4's server or AG-UI.

### Visible

"Every tool call streams as a typed step, so a client can show the work. A client can ask for a reply that matches its JSON Schema. Add a LangSmith key and runs are traced."

- Steps: the `b4.step` contract, `B4ToolStep` from `@b4run/sdk`, with labels and icons from a tool's `display` export. Backed by `/docs/ag-ui#step-events` and `/docs/tools`.
- Replies: the client sends `forwardedProps.responseSchema` over AG-UI, and the route must allow it. It works with OpenAI and Anthropic. Backed by `/docs/ag-ui#response-schema`.
- Traces: LangSmith, through LangGraph. `b4 dev` turns tracing on when it finds `LANGSMITH_API_KEY`. Without an account, `/runs/stream` shows the events live. Backed by `/docs/observability`.

### Tested

"Tests and evals replay saved model replies instead of calling a model. A live run is a local opt-in."

- Backed by `/docs/testing-agents`, `/docs/testing-agents/fixtures` and `/docs/evals`.
- Replies can be scripted by hand or recorded. The scaffolded test uses a scripted one. Only the model is replaced: tools and state really run.
- An eval that uses `llmJudge` also needs a saved reply for the judge. Live and record modes call OpenAI.

### Shipped

"One build writes a Node server and a LangSmith deployment. Add a Hono app or a Vercel function in config."

- Backed by `/docs/deployment`. Node (with a Dockerfile) and LangSmith are the defaults; Hono and Vercel are opt-in. Setting `build.targets` replaces the defaults, so list every target you want.
- `b4 build` writes artifacts. It does not deploy them.

### Models

"Eight model providers are built in: OpenAI, Anthropic, Google, Mistral, Groq, xAI, Ollama and OpenRouter. OpenAI ships installed; add the package for any other." Backed by `/docs/agents`.

## The restart claim

Verdict, 2026-12-29: supported for a run that is waiting on an approval. With the default SQLite stores, we parked a run on `tools.approve`, stopped the server, started a new process and approved. The tool ran once and the run finished. This held for `b4 dev` and `b4 start`, after both a clean stop and a hard kill. The same check has not been run against Postgres, and we found no repository test that covers an approval across a process restart.

It does not extend to a run that is working when the server dies. B4 marks that run as failed (`execution_lost`) and never replays it, because the tool may already have acted. A film may show the server restarting while the approval card waits. It must not show a restart during a model call or a tool.

## Do not say

- "Runs survive a crash" or "nothing is lost on restart". Only a waiting run resumes.
- "Every agent is served over Agent Protocol and AG-UI" as a claim about every build target.
- "Your tools run in a sandbox", or that network access is denied by default. Open egress is the default, and enforcement depends on the provider.
- "Every run is traced" without naming LangSmith and its key, or any claim of a built-in trace viewer. The Inspector shows memory, not traces.
- "Agents return structured replies" as a default, or for every provider.
- "Recorded runs replay". The model's replies are replayed; the rest of the run executes.
- "One build emits all four targets" without saying that two are opt-in.
- "Works with any model" or "all providers included".
- "No paid tier", "free forever" or any pricing claim, unless the owner confirms it. Say "MIT licensed" and "not a hosted platform".
- "No telemetry". Development commands report anonymous usage, with an opt-out. See `/docs/cli` and `/privacy`.
- That local and production behavior match exactly, or that B4 is stable or 1.0.
- That B4 replaces LangGraph. It runs on it.

## The framework and Agent Workspace

The framework is how you build and run an agent: an MIT-licensed TypeScript project in your own repository. Agent Workspace is a separate Mac app for working with agents, including B4 agents, Codex and Claude Code, and neither one requires the other.

"Not a hosted platform" is a claim about the framework only. Agent Workspace has an account and a hub that syncs conversations.
