# Next iterations roadmap

**26 December 2026 · Product proposal for review** · [Technical strategy](./superpowers/specs/2026-12-26-agent-releases-design.md) · [Implementation plan](./superpowers/plans/2026-12-26-agent-releases.md)

**First priority — deploy a B4.run project to LangSmith from the Mac.**
A developer can edit an ordinary folder, try the project locally, review
exactly what will leave the machine and deploy it to their own workspace.
The Mac app and CLI show the same verified revision and explain any failure.

**27 December · [Try the local rehearsal](../test/agent-releases/README.md).**
A private US LangSmith trial ran Hello through a temporary API client.
Hosted schema lookup failed for `/hello#agent`. Changing the hosted key
to `hello` let the model call the tool and persist the expected result.
The server denied anonymous and unrelated users access to the owner's
thread. All trial servers and trace projects were removed.

The v2 packer now emits that mapping. The Mac inspector reviews the files
locally. G0 remains open for a submission through the production client,
including effective runtime version checks, recovery and receipt verification.

## The first customer journey

1. Select a standalone B4 project or put it under `~/b4run`. Discovery reads
   names and markers only. Choose whether to trust and run the project.
2. Choose **Deploy to LangSmith** in B4 Projects. Select the workspace and
   private destination. Review the included files, exclusions, supported
   routes, missing bindings, permissions and expected charges.
3. Confirm one frozen package. B4 submits it, tracks the specific provider
   revision and tests the deployed agent with a real authenticated request.
   Open the verified deployment in LangSmith or inspect the same receipt
   through `agent-workspace`.
4. Edit the project and repeat. A local validation failure sends nothing.
   If a submission response is lost, the Mac looks up the attempt before
   offering another deployment. If health is unknown, the UI says so.

Use the basic starter's `/hello#agent` first. Then use **Release Notes**
to summarize a prepared changelog with a read-only tool. Keep real external
writes out of the first trial.

## How this extends the existing roadmap

The authoring work below established filesystem routes and backend adapters.
Keep those boundaries. [Permissions](../packages/permissions/README.md),
[memory](../packages/memory/README.md), [testing](../packages/testing/README.md)
and [evals](../packages/evals/README.md) already give authors composition tools.
The next question is which capabilities a particular LangSmith deployment
can support. Refuse unsupported configurations with a precise remedy.

| Layer | Responsibility |
| --- | --- |
| B4.run framework | Validate a closed project, build a clean LangSmith package and report supported features and refusals. Keep existing local commands and build defaults. |
| macOS and CLI | Use the existing coordinator to own deployment profiles, Keychain references, confirmation, submission, verification and recovery. Local-only use remains available. |
| Hub | After the Mac workflow works, synchronize a small read-only deployment summary. Add optional source backup separately. Existing accounts, relay and self-hosting keep working. |
| iOS | Display synchronized deployment status and freshness. Existing conversations and decisions continue through the paired Mac. |
| LangSmith | Host the agent in the developer's approved workspace. Verify the actual revision and private access. A graph export alone proves neither. |

The app counterpart extends §15 in `b4app/docs/roadmaps/2026-12-26-B4run-projects.md`.
Existing [Agent Protocol checks](./superpowers/plans/2026-11-05-agent-protocol-release.md)
remain independent. The first deployment needs no new Hub service or phone build.

## Delivery gates

| Gate | Deliverable | Exit test |
| --- | --- | --- |
| G0 · Qualify LangSmith | Clean package and one approved private starter deployment | Match the exact serving revision and assistant, prove a real invocation and access denials, record costs and clean up. A blocker leads to a LangSmith fix or narrower profile. |
| G1 · Deploy from the Mac | Manual deployment from B4 Projects and CLI | Deploy Release Notes, recover an interrupted attempt after restarting the coordinator, and inspect one verified receipt from both surfaces. |
| G2 · Sync deployment status | Optional Hub summary and iOS read-only view | The paired phone shows the right project, revision, timestamp and result. No source, credentials or new execution authority cross the mirror. |
| G3 · Save and restore | Opt-in snapshots, one writer, offline journal and handoff | Restore a revision into a sibling folder from an empty cache. A stale writer, missing root or revoked device cannot overwrite the head. |
| G4 · Private previews | Opt-in preview after a quiet period on the Mac | Coalesce rapid saves, use only test bindings and show a failed preview beside an unaffected published deployment. |
| G5 · Personal pilot | Controlled updates, rollback rehearsal, resource limits and signed distribution | Verify a second publication, interrupted update, recovery, export, revocation, cleanup and cost. Record provider-specific limits before inviting other developers. |

## How to measure progress

Measure time from project selection to the first successful LangSmith
invocation, unaided setup, repeat deployment, failed validation reasons,
uncertain submissions, duplicate resources and cost per verified deployment.
Keep source and conversation content out of analytics. After a personal pilot,
observe five developers. Look for four unaided first deployments and three
repeat deployments the following week. Stop expansion on any unauthorized
access, leaked secret or unaccounted charge. Estimate delivery after G0
using the measured steps. The brief's estimates included a different scope.

## Lower-priority designs for later

- **Independent conversations while the Mac sleeps.** Revisit execution
  ownership, approvals and recovery only in a future design. A successfully
  deployed graph does not establish this product capability.
- **B4-operated runners on AWS.** Explore separately after LangSmith usage
  reveals unmet needs. A blocked LangSmith deployment stays blocked, with no
  automatic change of provider or transfer to a different host.
- Defer browser sessions, team publishing, multi-writer editing and automatic
  Live updates until the deployment workflow has demonstrated demand.

## Historical roadmap after route authoring

The original text below records prior proposals and terminology.
The gates above supersede its priorities. For shipped behavior see the
[documentation](https://b4.run/docs/getting-started) and [README](../README.md).

This roadmap is the recommended continuation path after the route-authoring milestone now merged on `main`.

Its purpose is to close the gap between Dawn’s current state and the original product hypothesis:

- a meta-framework for the LangChain / LangGraph / Deep Agents space

The roadmap is intentionally phased. The current repo has enough CLI/runtime/authoring foundation to support broader authoring work, but it should not jump straight into every ambition at once.

## Where Dawn Stands Now

Dawn currently has:

- stable app/project plumbing
- stable route discovery and route identity (`index.ts` per route convention)
- local route execution and local dev runtime
- scenario testing and generated-app parity coverage
- a Dawn-owned backend-neutral authoring contract (`@dawn-ai/sdk`)
- a formal `BackendAdapter` interface in `@dawn-ai/sdk` with `execute()` and `stream()` methods
- `@dawn-ai/langgraph` as the first backend adapter (`graph` and `workflow` route kinds)
- `@dawn-ai/langchain` as the second backend adapter (`chain` route kind for LCEL runnables)
- `@dawn-ai/vite-plugin` for build-time tool schema inference from TypeScript types and JSDoc
- CLI-owned route discovery and normalization (no backend-specific imports for discovery)
- filesystem-driven tool registration and discovery with optional Zod schema exports
- Dawn-owned ReAct tool execution loop for chain routes (no AgentExecutor dependency)
- NDJSON streaming for `dawn run` and SSE streaming for `dawn dev`

Dawn does not yet have:

- a Deep Agents composition layer
- a mature higher-level model for tools, workflows, approvals, memory, evals, or traces

That means the next work should focus on Deep Agents integration and richer authoring systems.

The following should be treated as already stabilized enough for the roadmap phases below:

- app/project plumbing
- route discovery and route identity
- `verify` / `run` / `test` / `dev` command boundaries
- local dev runtime ownership
- first-generation route authoring and filesystem tool discovery
- `BackendAdapter` interface and adapter dispatch pattern
- LangChain-native authoring path (`chain` routes)
- tool schema inference pipeline (Vite plugin)

The following should be treated as still provisional and subject to new design work:

- Deep Agents authoring model
- higher-level tool composition
- streaming event type extensions

## Phase 1: Dawn-Owned Authoring Contract (Complete)

### Goal

Define a Dawn authoring contract that is semantically owned by Dawn rather than inherited from LangGraph implementation details.

### Status

This phase is complete as of the authoring-sdk milestone.

`@dawn-ai/sdk` is the Dawn-owned backend-neutral package containing the full author-facing contract: route types, runtime context types (`RuntimeContext`, `RuntimeTool`), and the `index.ts`-per-route convention. Tools are plain default-exported functions with names inferred from filenames. `@dawn-ai/langgraph` is now an adapter that implements the `@dawn-ai/sdk` contract and wires it to LangGraph execution.

Authors depend on `@dawn-ai/sdk` for type annotations only. `@dawn-ai/langgraph` remains available for backwards compatibility but is no longer the canonical author surface.

## Phase 2: LangChain-Native Authoring (Complete)

### Goal

Prove that the Dawn-owned authoring contract can support a real LangChain-native path instead of only the current LangGraph-thin surface.

### Status

This phase is complete as of the langchain-native milestone.

**New packages:**

- `@dawn-ai/langchain` — `BackendAdapter` for `chain` route kind, tool converter (Dawn tools → LangChain `DynamicStructuredTool`), Dawn-owned ReAct tool execution loop
- `@dawn-ai/vite-plugin` — build-time Zod schema inference from TypeScript function signatures and JSDoc via the TypeScript Compiler API

**Key changes:**

- `@dawn-ai/sdk` gained a formal `BackendAdapter` interface with `execute()` and `stream()` methods, and `RouteKind` expanded to `"chain" | "graph" | "workflow"`
- CLI now owns all route discovery and normalization — no more `@dawn-ai/langgraph` import for `normalizeRouteModule()`
- `@dawn-ai/langgraph` refactored to export `graphAdapter` and `workflowAdapter` as `BackendAdapter` implementations
- Chain routes use LCEL `Runnable` exports; Dawn automatically binds tools, injects route params, and propagates abort signals
- NDJSON streaming for `dawn run`, SSE streaming for `dawn dev`
- Tool discovery supports optional `export const schema` (Zod) alongside the Vite plugin inference path

The original design was recorded in `docs/superpowers/specs/2026-04-20-langchain-native-authoring-design.md`.

### Why This Came Second

This is the first real proof that Dawn is becoming a meta-framework instead of a LangGraph-first runtime shell.

The same Dawn contract drives a LangChain-native authoring path without warping the contract, which materially strengthens Dawn’s core thesis.

### What Was Deferred

- Deep Agents composition (Phase 3)
- Recursive type support in Vite plugin
- Better missing-dependency DX (`dawn verify` checks for `@langchain/core`)
- Custom SSE event types beyond the initial set

## Phase 3: Deep Agents Integration and Composition

### Goal

Extend the Dawn authoring contract into a composition model that can support Deep Agents without redefining Dawn’s core API yet again.

### Why This Comes Third

Deep Agents should validate that Dawn’s contract can scale to a richer orchestration layer, not define the contract from scratch.

If Deep Agents support forces a rewrite of the Dawn contract, Phase 1 was not strong enough.

### Scope

This phase should explore:

- how Deep Agents concepts map into Dawn authoring
- what composition primitives Dawn should own versus defer
- how multiple routes, tools, and execution layers compose within a Dawn app

This is where tool composition can start to move beyond simple discovery into richer orchestration, but only on top of the already-proven contract.

### Deliverables

- a design for Deep Agents integration on top of the Dawn contract, likely expressed through a package such as `@dawn-ai/deepagents`
- one or more proving examples
- execution and test coverage proving the integration path works
- explicit documentation of what Dawn owns versus what Deep Agents owns

Concrete likely outputs:

- a composition example that uses multiple Dawn-defined tools or routes
- proof that Deep Agents integration composes on top of the Dawn authoring contract instead of forking it
- one runtime or generated-app harness lane proving the Deep Agents path end to end

### Success Criteria

- Dawn can support a non-trivial composition path in the Deep Agents space
- the contract still feels Dawn-owned instead of backend-owned
- the package and docs story stays legible

### What To Defer

- broad deployment/runtime productization
- hosted workflow concepts
- LangSmith replacement ideas

## Phase 4: Richer Authoring Systems

This is a later phase, not the immediate next move.

Potential follow-on areas after the core meta-framework proof is stronger:

- approvals
- memory
- eval authoring
- richer tool policies
- more capable scenario authoring
- package and app upgrade guidance

These should only be pulled forward when the Dawn-owned authoring contract is strong enough that they can be added without destabilizing the foundation.

## Cross-Phase Constraints

These constraints should hold throughout the roadmap.

### Do Not Reopen The CLI/Runtime Boundary Without Cause

The current `verify` / `run` / `test` / `dev` split is good enough to support authoring work.

Do not restart plumbing churn unless a later phase exposes a real contract gap.

### Keep LangSmith As The Trace Layer

Dawn should not invent its own competing trace model.

If richer traces become necessary, they should layer on top of LangSmith semantics rather than fork them.

### Keep Dawn Out Of Deployment Runtime Ownership

Dawn should continue to own local lifecycle only.

Production deployment/runtime concerns should remain aligned with the Agent Server / LangSmith path.

### Preserve Filesystem Discovery As A Core Strength

Dawn’s strongest proven asset so far is filesystem-driven structure, discovery, and verification.

Future authoring systems should extend that strength rather than replace it with opaque registration patterns.

## Recommended Immediate Next Outcomes

Phases 1 and 2 are now complete. The next thread should aim to leave the repo with these outcomes:

1. A written design for Deep Agents integration on top of the `@dawn-ai/sdk` contract (Phase 3)
2. A decision on the `@dawn-ai/deepagents` adapter package structure and route kind
3. A concrete implementation plan for the first composition proof
4. At least one proving example that demonstrates Dawn can support a third execution backend without contract changes

If those outcomes are not reached, the next thread risks circling back to plumbing work instead of closing the actual product gap.

## Suggested Questions For The Next Thread

The next thread should probably resolve these questions in order:

1. What route kind and export name does Deep Agents use? Does `BackendAdapter` need changes to support it?
2. How do Deep Agents concepts (multi-agent orchestration, delegation) map into Dawn's route and tool model?
3. What does the `@dawn-ai/deepagents` adapter look like at its interface boundary with `@dawn-ai/sdk`?
4. What composition primitives does Dawn own versus delegate to Deep Agents?

## Related Documents

- [`docs/thread-handoff.md`](./thread-handoff.md)

The four archived references below are reproduced verbatim. Their
targets are no longer in the repository.

```text
- [`docs/superpowers/specs/2026-04-15-dawn-route-authoring-design.md`](./superpowers/specs/2026-04-15-dawn-route-authoring-design.md)
- [`docs/superpowers/specs/2026-04-20-langchain-native-authoring-design.md`](./superpowers/specs/2026-04-20-langchain-native-authoring-design.md)
- [`docs/superpowers/plans/2026-04-15-dawn-route-authoring.md`](./superpowers/plans/2026-04-15-dawn-route-authoring.md)
- [`docs/superpowers/plans/2026-04-20-langchain-native-authoring.md`](./superpowers/plans/2026-04-20-langchain-native-authoring.md)
```
