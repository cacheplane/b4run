import "server-only"

import { index } from "../../lib/api/read.mjs"
import { API_REFERENCE_PAGES } from "../components/docs/api-reference-pages"
import { ALL_DOCS_PAGES, breadcrumbsFor, type DocsPageHref } from "../components/docs/nav"
import { STATIC_LASTMOD } from "./lastmod"
import type { SeoPage, TechArticleSeoPage, WebPageSeoPage } from "./types"

export interface DocsSeoEntry {
  readonly path: DocsPageHref
  readonly title: string
  readonly description: string
  readonly sourcePath: string
}

export interface StaticDocsSeoPage extends TechArticleSeoPage {
  readonly sourcePath: string
}

export interface StaticWebSeoPage extends WebPageSeoPage {
  readonly sourcePath: string
}

export type DocsSeoRegistry = {
  readonly [Path in DocsPageHref]: StaticDocsSeoPage
}

export function requireValidLastModified(
  manifest: Readonly<Record<string, string>>,
  path: string,
): string {
  const value = manifest[path]
  const timestamp = value === undefined ? Number.NaN : Date.parse(value)

  if (
    value === undefined ||
    Number.isNaN(timestamp) ||
    new Date(timestamp).toISOString() !== value
  ) {
    throw new Error(`Missing or invalid last-modified date for ${path}`)
  }

  return value
}

export const DOCS_SEO_ENTRIES = [
  {
    path: "/docs/getting-started",
    title: "Getting Started",
    description:
      "Build your first B4.run agent: scaffold the basic template, write a typed tool, run it with a real model, and test it offline.",
    sourcePath: "apps/web/content/docs/getting-started.mdx",
  },
  {
    path: "/docs/mental-model",
    title: "Mental Model",
    description:
      "Understand how a B4.run app is put together on LangGraph.js: file-system routes, typed tools and state, runtime flow, persistence, and build boundaries.",
    sourcePath: "apps/web/content/docs/mental-model.mdx",
  },
  {
    path: "/docs/migrating-from-langgraph",
    title: "Migrating from LangGraph",
    description:
      "Migrate a LangGraph project incrementally by re-exporting compiled graphs as B4.run routes, preserving graph code, and validating runtime boundaries.",
    sourcePath: "apps/web/content/docs/migrating-from-langgraph.mdx",
  },
  {
    path: "/docs/routes",
    title: "Routes",
    description:
      "Define B4.run routes as file-system agent, workflow, graph, or chain entries; learn pathname rules, typed workflow tools, and local or protocol dispatch.",
    sourcePath: "apps/web/content/docs/routes.mdx",
  },
  {
    path: "/docs/agents",
    title: "Agents",
    description:
      "Build B4.run agent routes that choose tools at runtime, configure model providers and retries, and opt into memory, planning, skills, and subagents.",
    sourcePath: "apps/web/content/docs/agents.mdx",
  },
  {
    path: "/docs/tools",
    title: "Tools",
    description:
      "Author auto-discovered, type-inferred B4.run tools; share and scope them per route, add approvals or argument constraints, and use runtime context safely.",
    sourcePath: "apps/web/content/docs/tools.mdx",
  },
  {
    path: "/docs/state",
    title: "State",
    description:
      "Define JSON-serializable B4.run route state with a colocated schema, defaults, dynamic-segment inputs, custom reducers, and runtime boundary rules.",
    sourcePath: "apps/web/content/docs/state.mdx",
  },
  {
    path: "/docs/workspace",
    title: "Workspace Filesystem",
    description:
      "Use B4.run's workspace filesystem through built-in agent tools or ctx.fs, configure backends and middleware, and apply canonical-path permission gates.",
    sourcePath: "apps/web/content/docs/workspace.mdx",
  },
  {
    path: "/docs/middleware",
    title: "Middleware",
    description:
      "Gate B4.run route execution with one global middleware, pass request context to tools, understand endpoint coverage, and handle load failures.",
    sourcePath: "apps/web/content/docs/middleware.mdx",
  },
  {
    path: "/docs/dev-server",
    title: "Dev Server",
    description:
      "Run and operate B4.run's local dev server, including stable ports, route invocation, child-process restarts, logging, and protocol links.",
    sourcePath: "apps/web/content/docs/dev-server.mdx",
  },
  {
    path: "/docs/planning",
    title: "Planning",
    description:
      "Add a visible, state-backed todo plan to a B4.run agent with plan.md, writeTodos updates, generated types, and plan_update stream events.",
    sourcePath: "apps/web/content/docs/planning.mdx",
  },
  {
    path: "/docs/skills",
    title: "Skills",
    description:
      "Create route-local B4.run skills with frontmatter descriptions so models discover summaries and load full instructions on demand with readSkill.",
    sourcePath: "apps/web/content/docs/skills.mdx",
  },
  {
    path: "/docs/subagents",
    title: "Subagents",
    description:
      "Delegate bounded tasks to child B4.run agent routes with convention or keyed registration, tool scoping, per-edge policy, approvals, and streamed activity.",
    sourcePath: "apps/web/content/docs/subagents.mdx",
  },
  {
    path: "/docs/context-management",
    title: "Context Management",
    description:
      "Manage long agent histories with automatic tool-output offloading and optional conversation summarization, including limits and cleanup.",
    sourcePath: "apps/web/content/docs/context-management.mdx",
  },
  {
    path: "/docs/reasoning-effort",
    title: "Reasoning",
    description:
      "Configure route-level reasoning per provider: OpenAI effort and streamed summaries, Anthropic extended thinking, what B4.run checks, and subagent budgets.",
    sourcePath: "apps/web/content/docs/reasoning-effort.mdx",
  },
  {
    path: "/docs/retry",
    title: "Retry",
    description:
      "Configure per-agent retries and exponential backoff for transient LLM failures, with non-retryable errors, streaming limits, and abort behavior.",
    sourcePath: "apps/web/content/docs/retry.mdx",
  },
  {
    path: "/docs/memory",
    title: "Memory",
    description:
      "Choose among B4.run's workspace prompt, route prompt, and typed long-term memory mechanisms based on scope, ownership, governance, and retrieval.",
    sourcePath: "apps/web/content/docs/memory.mdx",
  },
  {
    path: "/docs/memory/long-term",
    title: "Long-term Memory",
    description:
      "Define typed route memory with schemas, namespace scopes, identity reconciliation, recall and remember tools, write governance, and stores.",
    sourcePath: "apps/web/content/docs/memory/long-term.mdx",
  },
  {
    path: "/docs/memory/retrieval",
    title: "Recall and Retrieval",
    description:
      "Search scoped active memory with keyword or hybrid vector ranking, time windows, fixed clocks, pgvector storage, and retrieval evaluation.",
    sourcePath: "apps/web/content/docs/memory/retrieval.mdx",
  },
  {
    path: "/docs/memory/episodes",
    title: "Episodes",
    description:
      "Record settled agent runs as episodic memory, configure retention, recall time windows, and distinguish runtime from agent-authored events.",
    sourcePath: "apps/web/content/docs/memory/episodes.mdx",
  },
  {
    path: "/docs/memory/distillation",
    title: "Distillation",
    description:
      "Maintain long-lived B4.run memory with explicit consolidation and reflection passes, provenance, retention, cost controls, and safe scheduling.",
    sourcePath: "apps/web/content/docs/memory/distillation.mdx",
  },
  {
    path: "/docs/memory/browse",
    title: "Browse and Manage Memory",
    description:
      "Build a tenant-scoped memory admin surface with validated filters, safe sorting, stable cursor pagination, exact counts, and guarded mutations.",
    sourcePath: "apps/web/content/docs/memory/browse.mdx",
  },
  {
    path: "/docs/dev-server/agent-protocol",
    title: "Agent Protocol",
    description:
      "Use B4.run's Agent Protocol for durable threads, checkpointed runs, SSE streaming, interrupts, resume, cancellation, and memory review.",
    sourcePath: "apps/web/content/docs/dev-server/agent-protocol.mdx",
  },
  {
    path: "/docs/ag-ui",
    title: "AG-UI and Web Clients",
    description:
      "Connect web clients to B4.run over AG-UI SSE, including request translation, activity rendering, threading, permissions, and disconnect behavior.",
    sourcePath: "apps/web/content/docs/ag-ui.mdx",
  },
  {
    path: "/docs/embedding",
    title: "Embed the Runtime",
    description:
      "Embed B4.run with serveRuntime or a fetch handler while owning authentication, store lifetimes, rooted routes, streaming, and shutdown.",
    sourcePath: "apps/web/content/docs/embedding.mdx",
  },
  {
    path: "/docs/testing-overview",
    title: "Testing Overview",
    description:
      "Choose between B4.run scenario tests, the agent test harness, and evals by what each runs, whether it calls a model, and where files live.",
    sourcePath: "apps/web/content/docs/testing-overview.mdx",
  },
  {
    path: "/docs/testing",
    title: "Scenario Testing",
    description:
      "Write colocated B4.run scenario suites with typed inputs, expectations, tool mocks, and local or server execution; test tools and filesystem middleware.",
    sourcePath: "apps/web/content/docs/testing.mdx",
  },
  {
    path: "/docs/testing-agents",
    title: "Agent Test Harness",
    description:
      "Test B4.run agents deterministically with replayed model fixtures while exercising tools, prompts, capabilities, and state across runtime boundaries.",
    sourcePath: "apps/web/content/docs/testing-agents.mdx",
  },
  {
    path: "/docs/testing-agents/fixtures",
    title: "Fixtures and Recording",
    description:
      "Author, record, commit, and replay deterministic B4.run model fixtures; understand matching, live-mode opt-in, CI drift checks, and harness cleanup.",
    sourcePath: "apps/web/content/docs/testing-agents/fixtures.mdx",
  },
  {
    path: "/docs/evals",
    title: "Evals",
    description:
      "Measure agent quality across datasets with B4.run evals, replayable fixtures, built-in or custom scorers, composable gates, and CI reports.",
    sourcePath: "apps/web/content/docs/evals.mdx",
  },
  {
    path: "/docs/security-architecture",
    title: "Security Architecture",
    description:
      "Secure a B4.run runtime with outer authentication and tenant authorization, then layer thread access, tool scope, permissions, and sandbox controls.",
    sourcePath: "apps/web/content/docs/security-architecture.mdx",
  },
  {
    path: "/docs/thread-access",
    title: "Thread Access",
    description:
      "Authorize B4.run thread creation, reads, updates, deletion, runs, and resumes with a fail-closed policy, ownership stamps, and enumeration-safe denials.",
    sourcePath: "apps/web/content/docs/thread-access.mdx",
  },
  {
    path: "/docs/access-control",
    title: "Access Control",
    description:
      "Learn how B4.run combines tool scoping, permission gates, execution sandboxes, and guarded subagent delegation for route access control.",
    sourcePath: "apps/web/content/docs/access-control.mdx",
  },
  {
    path: "/docs/permissions",
    title: "Permissions",
    description:
      "Configure B4.run's human-in-the-loop gates for commands, paths, tools, subagents, and memory writes, including modes and resume decisions.",
    sourcePath: "apps/web/content/docs/permissions.mdx",
  },
  {
    path: "/docs/approval-grants",
    title: "Approval Grants",
    description:
      "Bind each parked B4.run approval to a single-use grant that stops replayed and stale resumes, with modes, storage, and every failure code.",
    sourcePath: "apps/web/content/docs/approval-grants.mdx",
  },
  {
    path: "/docs/sandbox",
    title: "Execution Sandbox",
    description:
      "Configure per-thread execution sandboxes for workspace files, shell, network, environment, resources, lifecycle, providers, and testing.",
    sourcePath: "apps/web/content/docs/sandbox.mdx",
  },
  {
    path: "/docs/sandbox/kubernetes",
    title: "Kubernetes Sandbox",
    description:
      "Configure Pod-backed per-thread B4.run sandboxes with Helm infrastructure, RBAC, persistent workspaces, network policy, resource controls, and reaping.",
    sourcePath: "apps/web/content/docs/sandbox/kubernetes.mdx",
  },
  {
    path: "/docs/deployment",
    title: "Deployment Options",
    description:
      "Compare B4.run's Node, LangSmith, Hono, and Vercel deployment targets, their artifacts and capability boundaries, and the required validation workflow.",
    sourcePath: "apps/web/content/docs/deployment.mdx",
  },
  {
    path: "/docs/deployment/node",
    title: "Node and Docker",
    description:
      "Deploy B4.run's complete HTTP runtime with Node 24 or Docker, runtime secrets, durable stores, health checks, and coordinated shutdown.",
    sourcePath: "apps/web/content/docs/deployment/node.mdx",
  },
  {
    path: "/docs/deployment/kubernetes",
    title: "Kubernetes",
    description:
      "Deploy a B4.run Node image with Helm, configure probes, secrets, ServiceAccounts, persistence, rollouts, and replica coordination.",
    sourcePath: "apps/web/content/docs/deployment/kubernetes.mdx",
  },
  {
    path: "/docs/deployment/vercel",
    title: "Vercel",
    description:
      "Deploy B4.run to Vercel's Node 24 Fluid runtime: enable the target, read the Build Output tree, reconcile vercel.json, wire Neon, and deploy prebuilt.",
    sourcePath: "apps/web/content/docs/deployment/vercel.mdx",
  },
  {
    path: "/docs/deployment/edge",
    title: "Edge and Hono",
    description:
      "Learn when B4.run's Hono edge target fits, what it emits, which capabilities it rejects, and how to validate request-scoped deployment.",
    sourcePath: "apps/web/content/docs/deployment/edge.mdx",
  },
  {
    path: "/docs/deployment/langsmith",
    title: "LangSmith",
    description:
      "Build B4.run graph entries for LangSmith, choose assistant IDs, review missing HTTP surfaces, and resolve the Node version mismatch.",
    sourcePath: "apps/web/content/docs/deployment/langsmith.mdx",
  },
  {
    path: "/docs/persistence",
    title: "Persistence and Tenancy",
    description:
      "Plan B4.run persistence and tenant ownership across checkpoints, threads, permissions, long-term memory, workspaces, sandboxes, and replicas.",
    sourcePath: "apps/web/content/docs/persistence.mdx",
  },
  {
    path: "/docs/production-topology",
    title: "Production Topology",
    description:
      "Plan B4.run production topology from single-process storage through shared persistence, replica coordination, streaming, readiness, and shutdown.",
    sourcePath: "apps/web/content/docs/production-topology.mdx",
  },
  {
    path: "/docs/observability",
    title: "Observability",
    description:
      "Enable LangSmith tracing for B4.run runs, inspect nested model, tool, and subagent traces, and stream live runtime events over SSE.",
    sourcePath: "apps/web/content/docs/observability.mdx",
  },
  {
    path: "/docs/inspector",
    title: "Inspector",
    description:
      "Inspect B4.run memory in a local browser UI with ranked search, filters, live refresh, timelines, candidate approval, rejection, and deletion.",
    sourcePath: "apps/web/content/docs/inspector.mdx",
  },
  {
    path: "/docs/troubleshooting",
    title: "Troubleshooting",
    description:
      "Fix common B4.run problems by symptom: route discovery, missing provider packages or keys, busy ports, Docker, stuck approvals, and Node version.",
    sourcePath: "apps/web/content/docs/troubleshooting.mdx",
  },
  {
    path: "/docs/upgrading",
    title: "Upgrading",
    description:
      "Upgrade B4.run by pinning package versions, reading intervening release notes, updating Node and imports, regenerating types, and verifying behavior.",
    sourcePath: "apps/web/content/docs/upgrading.mdx",
  },
  {
    path: "/docs/recipes",
    title: "Recipes Overview",
    description:
      "Find task-focused B4.run recipes for adding tools and typed state, authentication, streaming, retries, route dispatch, web UI, testing, and deployment.",
    sourcePath: "apps/web/content/docs/recipes/index.mdx",
  },
  {
    path: "/docs/recipes/add-a-tool",
    title: "Add a Tool",
    description:
      "Add a typed B4.run tool by placing a file in a route or shared tools directory, regenerating route types, and calling it from a workflow.",
    sourcePath: "apps/web/content/docs/recipes/add-a-tool.mdx",
  },
  {
    path: "/docs/recipes/typed-state",
    title: "Typed State",
    description:
      "Define JSON-serializable route state with Zod, validate workflow input, apply defaults, and pass dynamic-segment values through the run input.",
    sourcePath: "apps/web/content/docs/recipes/typed-state.mdx",
  },
  {
    path: "/docs/recipes/auth-middleware",
    title: "Auth Middleware",
    description:
      "Add B4.run execution authentication with middleware that rejects requests and passes verified identity to tools; protect bypassed endpoints separately.",
    sourcePath: "apps/web/content/docs/recipes/auth-middleware.mdx",
  },
  {
    path: "/docs/recipes/stream-output",
    title: "Stream Output",
    description:
      "Call B4.run's Agent Protocol streaming endpoint, parse SSE frames and heartbeats, and handle text, tool, plan, interrupt, subagent, and done events.",
    sourcePath: "apps/web/content/docs/recipes/stream-output.mdx",
  },
  {
    path: "/docs/recipes/retry-flaky-tools",
    title: "Retry Transient Model Calls",
    description:
      "Configure per-route retries for transient model or provider failures, understand backoff and streaming limits, and keep tool retry in application code.",
    sourcePath: "apps/web/content/docs/recipes/retry-flaky-tools.mdx",
  },
  {
    path: "/docs/recipes/dispatch-from-route",
    title: "Dispatch from a Route",
    description:
      "Dispatch work to a B4.run subagent with the generated task tool, or call a separate Agent Protocol service over HTTP when crossing deployments.",
    sourcePath: "apps/web/content/docs/recipes/dispatch-from-route.mdx",
  },
  {
    path: "/docs/recipes/navlog",
    title: "Navlog Example App",
    description:
      "The flagship B4.run example: a live VFR flight planner. Try the demo, run it locally, deploy it, and tour how its agent and web client are built.",
    sourcePath: "apps/web/content/docs/recipes/navlog.mdx",
  },
  {
    path: "/docs/recipes/software-factory",
    title: "Software Factory Example",
    description:
      "Turn a GitHub issue into a merged fix with a person at two gates, a sandboxed builder, and an independent check the builder never sees.",
    sourcePath: "apps/web/content/docs/recipes/software-factory.mdx",
  },
  {
    path: "/docs/recipes/flight-planner",
    title: "Build a Flight Planner",
    description:
      "Build a B4.run VFR flight planner for a Cessna 172N: weather facts and a POH-grounded navlog in code, a subagent, memory, keyless tests and a Workbench.",
    sourcePath: "apps/web/content/docs/recipes/flight-planner.mdx",
  },
  {
    path: "/docs/recipes/flight-planner-web-ui",
    title: "Flight Planner Web UI",
    description:
      "Connect the flight-planner demo to CopilotKit over AG-UI with thread hydration, image attachments, plan and subagent cards, and memory-candidate review.",
    sourcePath: "apps/web/content/docs/recipes/flight-planner-web-ui.mdx",
  },
  {
    path: "/docs/blueprints",
    title: "Blueprints",
    description:
      "Learn how to list, apply, self-host, and author B4.run blueprints as agent-facing Markdown guides for wiring external integrations.",
    sourcePath: "apps/web/content/docs/blueprints.mdx",
  },
  {
    path: "/docs/configuration",
    title: "Configuration Reference",
    description:
      "Configure B4.run app discovery, backends, permissions, stores, environment loading, context management, build targets, sandboxes, and memory.",
    sourcePath: "apps/web/content/docs/configuration.mdx",
  },
  {
    path: "/docs/cli",
    title: "CLI Reference",
    description:
      "Use B4.run's CLI to add integrations, validate, verify, build, serve, test, evaluate, inspect, and manage routes, types, and memory.",
    sourcePath: "apps/web/content/docs/cli.mdx",
  },
  {
    path: "/docs/api",
    title: "API Reference",
    description:
      "Choose the B4.run package, subpath, executable, or generated surface for exact exports, defaults, errors, compatibility, and lifecycle rules.",
    sourcePath: "apps/web/content/docs/api.mdx",
  },
  {
    path: "/docs/api/sdk",
    title: "@b4run/sdk",
    description:
      "Reference @b4run/sdk route-authoring APIs for agents, middleware, memory, thread access, model validation, tools, and scenario testing.",
    sourcePath: "apps/web/content/docs/api/sdk.mdx",
  },
  {
    path: "/docs/api/cli",
    title: "@b4run/cli",
    description:
      "Reference @b4run/cli commands and exports for embedding the Node runtime, composing edge fetch handlers, and accessing low-level runtime tools.",
    sourcePath: "apps/web/content/docs/api/cli.mdx",
  },
  {
    path: "/docs/api/core",
    title: "@b4run/core",
    description:
      "Reference @b4run/core exports for capabilities, configuration loading, route discovery, state resolution, and generated B4.run types.",
    sourcePath: "apps/web/content/docs/api/core.mdx",
  },
  {
    path: "/docs/api/ag-ui",
    title: "@b4run/ag-ui",
    description:
      "Reference @b4run/ag-ui exports for translating run input and stream events, encoding SSE, and rendering plan and subagent activities.",
    sourcePath: "apps/web/content/docs/api/ag-ui.mdx",
  },
  {
    path: "/docs/api/memory",
    title: "@b4run/memory",
    description:
      "Reference @b4run/memory stores and utilities for browsing, namespacing, ranking, reconciliation, SQLite persistence, and vector recall.",
    sourcePath: "apps/web/content/docs/api/memory.mdx",
  },
  {
    path: "/docs/api/memory-pgvector",
    title: "@b4run/memory-pgvector",
    description:
      "Configure @b4run/memory-pgvector for shared Postgres memory, including dimensions, schema initialization, pool ownership, and hybrid retrieval.",
    sourcePath: "apps/web/content/docs/api/memory-pgvector.mdx",
  },
  {
    path: "/docs/api/postgres-storage",
    title: "@b4run/postgres-storage",
    description:
      "Reference shared Postgres checkpoints, threads, and permission stores, including edge and Node entry points, migrations, and pool ownership.",
    sourcePath: "apps/web/content/docs/api/postgres-storage.mdx",
  },
  {
    path: "/docs/api/testing",
    title: "@b4run/testing",
    description:
      "Reference @b4run/testing harnesses, fixtures, matchers, recorders, and conformance suites for programmatic B4.run tests.",
    sourcePath: "apps/web/content/docs/api/testing.mdx",
  },
  {
    path: "/docs/api/evals",
    title: "@b4run/evals",
    description:
      "Reference @b4run/evals for defining datasets and scorers, running repeatable evaluations, aggregating scores, and enforcing report gates.",
    sourcePath: "apps/web/content/docs/api/evals.mdx",
  },
  {
    path: "/docs/api/generated-routes",
    title: "b4:routes",
    description:
      "Use generated b4:routes types for route paths, dynamic parameters, tools, and state, including conditional exports and regeneration rules.",
    sourcePath: "apps/web/content/docs/api/generated-routes.mdx",
  },
  {
    path: "/docs/api/permissions",
    title: "@b4run/permissions",
    description:
      "Reference @b4run/permissions matching rules, request types, modes, pattern boundaries, and local persistent approval-store lifecycle.",
    sourcePath: "apps/web/content/docs/api/permissions.mdx",
  },
  {
    path: "/docs/api/workspace",
    title: "@b4run/workspace",
    description:
      "Reference portable workspace filesystem, command, sandbox, middleware, and logging contracts plus Node backends and their trust boundaries.",
    sourcePath: "apps/web/content/docs/api/workspace.mdx",
  },
  {
    path: "/docs/api/sandbox",
    title: "@b4run/sandbox",
    description:
      "Reference Docker and Kubernetes sandbox providers, lifecycle and network caveats, error behavior, and the provider conformance suite.",
    sourcePath: "apps/web/content/docs/api/sandbox.mdx",
  },
  {
    path: "/docs/api/langgraph",
    title: "@b4run/langgraph",
    description:
      "Reference @b4run/langgraph contracts for validating, normalizing, and executing graph or workflow route modules through B4.run adapters.",
    sourcePath: "apps/web/content/docs/api/langgraph.mdx",
  },
  {
    path: "/docs/api/langchain",
    title: "@b4run/langchain",
    description:
      "Reference @b4run/langchain adapters for agent materialization, provider loading, retries, tool loops, offloading, summarization, and subagents.",
    sourcePath: "apps/web/content/docs/api/langchain.mdx",
  },
  {
    path: "/docs/api/sqlite-storage",
    title: "@b4run/sqlite-storage",
    description:
      "Reference local SQLite checkpoint and thread persistence, including store contracts, ordering, database modes, and lifecycle caveats.",
    sourcePath: "apps/web/content/docs/api/sqlite-storage.mdx",
  },
  {
    path: "/docs/errors",
    title: "Error Codes",
    description:
      "Look up B4.run error codes by category for configuration, sandbox, permissions, model providers, runtime stores, and imports.",
    sourcePath: "apps/web/content/docs/errors.mdx",
  },
  {
    path: "/docs/faq",
    title: "FAQ",
    description:
      "Get direct answers about B4.run's LangGraph foundation, TypeScript scope, model providers, build targets, production status, and migration.",
    sourcePath: "apps/web/content/docs/faq.mdx",
  },
  {
    path: "/docs/app",
    title: "What is Agent Workspace?",
    description:
      "Bring Codex, Claude Code, and B4 conversations into one workspace on your Mac, with projects and an iPhone companion.",
    sourcePath: "apps/web/content/docs/app/index.mdx",
  },
  {
    path: "/docs/app/install",
    title: "Install and sign in",
    description:
      "Install Agent Workspace on your Mac, and understand how the app account differs from your agent provider login.",
    sourcePath: "apps/web/content/docs/app/install.mdx",
  },
  {
    path: "/docs/app/codex",
    title: "Connect Codex",
    description:
      "Connect the Codex runtime installed on your Mac to Agent Workspace, check its login, and choose a project for your first conversation.",
    sourcePath: "apps/web/content/docs/app/codex.mdx",
  },
  {
    path: "/docs/app/claude-code",
    title: "Connect Claude Code",
    description:
      "Connect your existing Claude Code installation to Agent Workspace and understand where runtime authentication and project access are managed.",
    sourcePath: "apps/web/content/docs/app/claude-code.mdx",
  },
  {
    path: "/docs/app/first-conversation",
    title: "Your first conversation",
    description:
      "Start an Agent Workspace conversation and follow your request through a turn, tool activity, an approval, and the agent response.",
    sourcePath: "apps/web/content/docs/app/first-conversation.mdx",
  },
  {
    path: "/docs/app/manage-work",
    title: "Manage your work",
    description:
      "Organize Agent Workspace projects and conversations so you can find work, follow its progress, and return to a thread with its context.",
    sourcePath: "apps/web/content/docs/app/manage-work.mdx",
  },
  {
    path: "/docs/app/iphone",
    title: "Use Agent Workspace on your iPhone",
    description:
      "Understand how the Agent Workspace iPhone companion follows conversations running on your Mac, including pairing, sync, and availability.",
    sourcePath: "apps/web/content/docs/app/iphone.mdx",
  },
  {
    path: "/docs/app/accounts-and-data",
    title: "Accounts, privacy, and sync",
    description:
      "Understand the Agent Workspace account, provider credentials, local conversation data, and what sync means for your Mac and iPhone.",
    sourcePath: "apps/web/content/docs/app/accounts-and-data.mdx",
  },
  {
    path: "/docs/app/troubleshooting",
    title: "Troubleshooting",
    description:
      "Match Agent Workspace connection, login, and conversation states to concrete recovery steps, starting with the runtime on your Mac.",
    sourcePath: "apps/web/content/docs/app/troubleshooting.mdx",
  },
  {
    path: "/docs/app/b4-agents",
    title: "Use a B4 agent",
    description:
      "Connect a B4 server to Agent Workspace, explore the maintained Navlog example, and continue into the framework guides for building agents.",
    sourcePath: "apps/web/content/docs/app/b4-agents.mdx",
  },
] as const satisfies readonly DocsSeoEntry[]

function toStaticDocsSeoPage(entry: DocsSeoEntry): StaticDocsSeoPage {
  return {
    ...entry,
    canonical: `https://b4.run${entry.path}`,
    kind: "TechArticle",
    routeKind: "docs",
    // Structured data starts at the site root; the visible trail starts at Docs.
    breadcrumbs: [{ label: "Home", href: "/" }, ...breadcrumbsFor(entry.path)],
    lastModified: requireValidLastModified(STATIC_LASTMOD, entry.path),
  }
}

export function buildDocsSeoRegistry(entries: readonly DocsSeoEntry[]): DocsSeoRegistry {
  const expectedHrefs = new Set<DocsPageHref>(ALL_DOCS_PAGES.map(({ href }) => href))
  const pages: Partial<Record<DocsPageHref, StaticDocsSeoPage>> = {}

  for (const entry of entries) {
    if (Object.hasOwn(pages, entry.path)) {
      throw new Error(`Duplicate docs SEO entry: ${entry.path}`)
    }
    if (!expectedHrefs.has(entry.path)) {
      throw new Error(`Extra docs SEO entry: ${entry.path}`)
    }
    pages[entry.path] = toStaticDocsSeoPage(entry)
  }

  for (const href of expectedHrefs) {
    if (!Object.hasOwn(pages, href)) {
      throw new Error(`Missing docs SEO entry: ${href}`)
    }
  }

  return pages as DocsSeoRegistry
}

export const DOCS_SEO_PAGES: DocsSeoRegistry = buildDocsSeoRegistry(DOCS_SEO_ENTRIES)

// Only the compact listings are needed for discovery, including social cards.
// Keep generated leaves out of the authored nav and its previous/next order.
function normalizeApiDescription(description: string): string {
  const sentence = /[.!?]$/.test(description) ? description : `${description}.`
  if (sentence.length > 155) return `${sentence.slice(0, 152).trimEnd()}...`
  if (sentence.length < 50) return `${sentence} See the TypeScript declaration and import syntax.`
  return sentence
}

function generatedApiPages(): Record<string, TechArticleSeoPage> {
  const pages: Record<string, TechArticleSeoPage> = {}
  const imports = new Map(index.entries.map((entry) => [entry.importPath, entry]))
  for (const record of [...index.entries, ...index.symbols]) {
    const entry = imports.get(record.importPath)
    const parent = API_REFERENCE_PAGES.find((page) => page.label === entry?.packageName)
    if (!entry || !parent) throw new Error(`Missing API parent for ${record.href}`)
    const path = record.href
    const symbol = "name" in record ? record : undefined
    if (!symbol && path === parent.href) continue
    if (Object.hasOwn(pages, path) || Object.hasOwn(DOCS_SEO_PAGES, path)) {
      throw new Error(`Duplicate API route: ${path}`)
    }
    const title = symbol ? `${symbol.name} · ${entry.importPath}` : entry.importPath
    const summary = symbol?.summary
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replaceAll("`", "")
      .replace(/\s+/g, " ")
      .trim()
    const description = symbol
      ? `${symbol.name} from ${entry.importPath}. ${summary || "View the TypeScript declaration and import syntax for this B4.run export."}`
      : `Browse the TypeScript exports of ${entry.importPath}, with import examples, signatures and runtime information.`
    pages[path] = {
      path,
      title,
      description: normalizeApiDescription(description),
      canonical: `https://b4.run${path}`,
      kind: "TechArticle",
      routeKind: "docs",
      breadcrumbs: [
        ...DOCS_SEO_PAGES[parent.href].breadcrumbs.slice(0, -1),
        { label: parent.label, href: parent.href },
        ...(symbol && entry.href !== parent.href
          ? [{ label: entry.importPath, href: entry.href }]
          : []),
        { label: symbol?.name ?? entry.importPath },
      ],
      lastModified: requireValidLastModified(STATIC_LASTMOD, path),
    }
  }
  return pages
}

export const ALL_DOCS_SEO_PAGES: Readonly<Record<string, TechArticleSeoPage>> = {
  ...DOCS_SEO_PAGES,
  ...generatedApiPages(),
}

export const HOME_SEO_PAGE: StaticWebSeoPage = {
  path: "/",
  canonical: "https://b4.run/",
  title: "B4.run: Dropbox for agents",
  description:
    "Agent Workspace saves snapshots of your B4 project as you edit it. Run Codex, Claude Code and B4 agents on your Mac, and see which ones need you.",
  kind: "WebPage",
  routeKind: "home",
  breadcrumbs: [],
  lastModified: requireValidLastModified(STATIC_LASTMOD, "/"),
  sourcePath: "apps/web/app/page.tsx",
}
export const APP_SEO_PAGE: StaticWebSeoPage = {
  path: "/app",
  canonical: "https://b4.run/app",
  title: "Agent Workspace: one Mac app for all your agents",
  description:
    "Follow Codex, Claude Code and your B4 agents in one window on your Mac, and answer the ones waiting on you. Free to download.",
  kind: "WebPage",
  routeKind: "page",
  breadcrumbs: [{ label: "Home", href: "/" }, { label: "Agent Workspace" }],
  lastModified: requireValidLastModified(STATIC_LASTMOD, "/app"),
  socialImage: "/app/opengraph-image",
  sourcePath: "apps/web/app/app/page.tsx",
}
export const FRAMEWORK_SEO_PAGE: StaticWebSeoPage = {
  path: "/framework",
  canonical: "https://b4.run/framework",
  title: "B4: the TypeScript framework for production agents",
  description:
    "Build an agent as a folder of TypeScript files. B4 runs it on LangGraph.js and serves it over Agent Protocol and AG-UI. MIT licensed.",
  kind: "WebPage",
  routeKind: "page",
  breadcrumbs: [{ label: "Home", href: "/" }, { label: "Framework" }],
  lastModified: requireValidLastModified(STATIC_LASTMOD, "/framework"),
  socialImage: "/framework/opengraph-image",
  sourcePath: "apps/web/app/framework/page.tsx",
}
export const PRIVACY_SEO_PAGE: StaticWebSeoPage = {
  path: "/privacy",
  canonical: "https://b4.run/privacy",
  title: "Privacy",
  description:
    "How B4.run's website and CLI record anonymous signals, what happens to an email you give us, and how to opt out or ask for deletion.",
  kind: "WebPage",
  routeKind: "legal",
  breadcrumbs: [{ label: "Home", href: "/" }, { label: "Privacy" }],
  lastModified: requireValidLastModified(STATIC_LASTMOD, "/privacy"),
  sourcePath: "apps/web/content/privacy.mdx",
}
export const UPDATES_SEO_PAGE: StaticWebSeoPage = {
  path: "/updates",
  canonical: "https://b4.run/updates",
  title: "Updates from the founder",
  description:
    "Get occasional B4.run updates from Brian, and an offer of a hands-on session to get your agent into production.",
  kind: "WebPage",
  routeKind: "page",
  breadcrumbs: [{ label: "Home", href: "/" }, { label: "Updates" }],
  lastModified: requireValidLastModified(STATIC_LASTMOD, "/updates"),
  sourcePath: "apps/web/content/updates.mdx",
}
export const DOCS_HOME_SEO_PAGE: StaticWebSeoPage = {
  path: "/docs",
  canonical: "https://b4.run/docs",
  title: "Documentation | B4.run",
  description: "Use Agent Workspace on your Mac, or build agents with the B4 framework.",
  kind: "WebPage",
  routeKind: "page",
  breadcrumbs: [{ label: "Home", href: "/" }, { label: "Docs" }],
  lastModified: requireValidLastModified(STATIC_LASTMOD, "/docs"),
  sourcePath: "apps/web/app/docs/page.tsx",
}
export const STATIC_SEO_PAGES: Readonly<Record<string, SeoPage>> = {
  [HOME_SEO_PAGE.path]: HOME_SEO_PAGE,
  [APP_SEO_PAGE.path]: APP_SEO_PAGE,
  [FRAMEWORK_SEO_PAGE.path]: FRAMEWORK_SEO_PAGE,
  [DOCS_HOME_SEO_PAGE.path]: DOCS_HOME_SEO_PAGE,
  [PRIVACY_SEO_PAGE.path]: PRIVACY_SEO_PAGE,
  [UPDATES_SEO_PAGE.path]: UPDATES_SEO_PAGE,
  ...ALL_DOCS_SEO_PAGES,
}
