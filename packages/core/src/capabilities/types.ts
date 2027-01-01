import type { PermissionsStore } from "@b4run/permissions"
import type { B4Agent, GateDecision, WorkspaceFs } from "@b4run/sdk"
import type { ExecBackend, FilesystemBackend } from "@b4run/workspace"
import type { ResolvedSubagent } from "../subagents/types.js"
import type { ResolvedStateField, RouteManifest } from "../types.js"

// Literal unions mirroring @b4run/memory's MemoryKind/MemoryStatus/
// MemorySource["type"]. Declared locally (NOT imported) because core must not
// depend on @b4run/memory — its barrel pulls node:sqlite (see the inline
// comment in built-in/memory.ts). Keep in lockstep with packages/memory/src/types.ts.
export type MemoryKindLike = "semantic" | "episodic" | "procedural" | "reflection"
export type MemoryStatusLike = "candidate" | "active" | "superseded"
export type MemorySourceTypeLike = "run" | "user" | "tool" | "eval" | "human"

export interface MemoryRecordLike {
  readonly id: string
  readonly kind: MemoryKindLike
  readonly namespace: string
  readonly content: string
  readonly data: Record<string, unknown>
  readonly source: { readonly type: MemorySourceTypeLike; readonly id: string }
  readonly confidence: number
  readonly tags: readonly string[]
  readonly status: MemoryStatusLike
  readonly createdAt: string
  readonly updatedAt: string
  readonly supersedes?: readonly string[]
  /** When the remembered event actually happened (episodic); defaults to createdAt. */
  readonly effectiveAt?: string
  /** When the row stops being recallable (with `now` supplied) and becomes prunable. */
  readonly expiresAt?: string
}

/**
 * Pluggable text embedder for opt-in vector/semantic recall. Structural — the
 * concrete implementations (`openaiEmbedder`, `fakeEmbedder`) live outside core.
 */
export interface Embedder {
  readonly id: string
  readonly dims: number
  embed(texts: readonly string[]): Promise<Float32Array[]>
}

/** Mirror of @b4run/memory's `BrowseSortField`. */
export type BrowseSortFieldLike =
  | "updatedAt"
  | "createdAt"
  | "confidence"
  | "namespace"
  | "kind"
  | "status"

/** Mirror of @b4run/memory's `BrowseSortEntry`. */
export interface BrowseSortEntryLike {
  readonly field: BrowseSortFieldLike
  readonly dir: "asc" | "desc"
}

/** Mirror of @b4run/memory's `BrowseFilter`. */
export type BrowseFilterLike =
  // Split per field, mirroring `BrowseFilter`: a shared `field: "status" | "kind"` arm
  // with `values: readonly string[]` would compile a typo'd value.
  | {
      readonly field: "status"
      readonly op: "in" | "notIn"
      readonly values: readonly MemoryStatusLike[]
    }
  | {
      readonly field: "kind"
      readonly op: "in" | "notIn"
      readonly values: readonly MemoryKindLike[]
    }
  | {
      readonly field: "content"
      readonly op: "contains" | "notContains" | "equals" | "notEquals" | "startsWith" | "endsWith"
      readonly value: string
    }
  | {
      readonly field: "namespace"
      readonly op: "equals" | "startsWith"
      readonly value: string
    }
  | {
      readonly field: "confidence"
      readonly op: "eq" | "neq" | "gt" | "gte" | "lt" | "lte"
      readonly value: number
    }
  | {
      readonly field: "confidence"
      readonly op: "between"
      readonly min: number
      readonly max: number
    }
  | {
      readonly field: "updatedAt"
      readonly op: "onDay" | "beforeDay" | "afterDay"
      readonly day: string
    }
  | {
      readonly field: "updatedAt"
      readonly op: "betweenDays"
      readonly fromDay: string
      readonly untilDay: string
    }

/**
 * Structural mirror of @b4run/memory's `BrowseQuery`. Named (not inlined on
 * `MemoryStoreLike.browse`) so drift is a one-line diff instead of an invisible
 * parameter tweak, and so the parity tripwire can compare it directly — see
 * packages/testing/test/memory-contract-parity.contract.ts for why comparing the
 * STORE types is not enough. Keep in lockstep with packages/memory/src/types.ts.
 */
export interface BrowseQueryLike {
  readonly namespacePrefix?: string
  /** EXACT namespace. Distinct from `namespacePrefix`: byte-exact, case-sensitive, no
   *  prefix semantics. ANDed with everything else, `namespacePrefix` included. */
  readonly namespace?: string
  /** One status, or a set matching any of them. An EMPTY set matches NOTHING —
   *  "any of none" is false; reading it as "unfiltered" would show every row to a
   *  caller that had just narrowed to zero. */
  readonly status?: MemoryStatusLike | readonly MemoryStatusLike[]
  /** One kind, or a set matching any of them; an empty set matches nothing. */
  readonly kind?: MemoryKindLike | readonly MemoryKindLike[]
  readonly sourceType?: MemorySourceTypeLike
  readonly limit?: number
  readonly offset?: number
  /** ISO lower bound (inclusive) on COALESCE(effectiveAt, createdAt). */
  readonly since?: string
  /** ISO upper bound (exclusive) on COALESCE(effectiveAt, createdAt). */
  readonly until?: string
  /** When supplied, rows with expiresAt <= now are excluded (matches search's `now`). */
  readonly now?: string
  /** AND-combined normalized predicates: at most one per `field`, at most 8 in total,
   *  both enforced. The `status`/`kind`/`content`/`namespace` arms are evaluated;
   *  `confidence` and `updatedAt` are rejected rather than ignored. */
  readonly filters?: readonly BrowseFilterLike[]
  /** Applied in order, always terminated store-side by an `id ASC` tie-break so every
   *  window is deterministic. Absent or empty = `updatedAt DESC`. */
  readonly orderBy?: readonly BrowseSortEntryLike[]
  /** Opaque continuation from a prior `BrowsePageLike`. It belongs to the query that
   *  produced it: the store recomputes the fingerprint and rejects a mismatch — `now`
   *  included, so a caller walking pages must hold ONE `now` for the whole walk. */
  readonly cursor?: string
}

/** Structural mirror of @b4run/memory's `BrowsePage`. See `BrowseQueryLike`. */
export interface BrowsePageLike {
  readonly records: readonly MemoryRecordLike[]
  /** Exact count of the whole matching set. Rows and total are two separate statements
   *  in both in-repo stores today, so a concurrent write can momentarily skew them. */
  readonly total: number
  /** Opaque keyset continuation, or null when this window did not fill `limit`. Issued
   *  whenever the page filled, so the last one may return zero rows. */
  readonly continuation: string | null
}

export interface MemoryStoreLike {
  /** Optional transactional writer. Read-only adapters can still serve recall. */
  remember?(
    record: MemoryRecordLike,
    options: {
      readonly identityKeys: readonly string[]
      readonly operationId?: string
      readonly embed?: () => Promise<
        { embedding: Float32Array; embeddingModel: string } | undefined
      >
      readonly authorize?: (
        previous: MemoryRecordLike,
        proposal: string,
      ) => Promise<{ allowed: true } | { allowed: false; reason: string }>
    },
  ): Promise<
    | { action: "stored" | "candidate" | "already_active" | "updated"; id: string }
    | { action: "superseded"; id: string; previousId: string }
    | { action: "denied"; id: string; content: string; reason: string }
  >

  put(
    rec: MemoryRecordLike,
    opts?: { embedding?: Float32Array; embeddingModel?: string },
  ): Promise<void>
  get(id: string): Promise<MemoryRecordLike | null>
  search(q: {
    namespace: string
    query?: string
    kind?: MemoryKindLike
    tags?: readonly string[]
    status?: MemoryStatusLike
    limit?: number
    /** ISO recency reference for ranked searches; stores may ignore it for
     *  ranking. Also excludes rows with expiresAt <= now. */
    now?: string
    /** ISO lower bound (inclusive) on COALESCE(effectiveAt, createdAt). */
    since?: string
    /** ISO upper bound (exclusive) on COALESCE(effectiveAt, createdAt). */
    until?: string
    /** When present, the store runs the hybrid keyword+vector path. */
    queryEmbedding?: Float32Array
    /** Only rows whose stored embedding model equals this are vector-compared. */
    embedderId?: string
    /** Hybrid ranking tuning; structural — the store validates. */
    vector?: unknown
  }): Promise<readonly MemoryRecordLike[]>
  update(id: string, patch: Partial<MemoryRecordLike>): Promise<void>
  supersede(id: string, bySupersedingId: string): Promise<void>
  delete(id: string): Promise<void>
  listCandidates(namespacePrefix: string): Promise<readonly MemoryRecordLike[]>
  /** Cross-namespace/status listing for inspection UIs. Ordered updated_at DESC, id ASC. */
  browse(q?: BrowseQueryLike): Promise<BrowsePageLike>
  /** Aggregate counts for facet UIs. */
  stats(opts?: { readonly namespacePrefix?: string }): Promise<{
    readonly total: number
    readonly byStatus: Readonly<Record<string, number>>
    readonly byKind: Readonly<Record<string, number>>
    readonly byNamespace: Readonly<Record<string, number>>
    readonly bySourceType: Readonly<Record<string, number>>
  }>
  /** Prune serializes with managed writes and supports exact namespace retention. */
  readonly coordinatedPrune?: true
  /** Delete (a) rows of any kind with expiresAt <= now, and (b) when cap is
   *  set, the oldest episodic rows beyond `cap` per namespace (ordered by
   *  COALESCE(effectiveAt, createdAt), id tiebreak). */
  prune(opts: {
    readonly now: string
    /** Exact namespace for runtime retention. Takes precedence over namespacePrefix. */
    readonly namespace?: string
    readonly namespacePrefix?: string
    readonly cap?: number
  }): Promise<{
    readonly deletedExpired: number
    readonly deletedOverCap: number
  }>
}

/**
 * Memory write-governance mode. "ask" = auto's exact write semantics, except
 * SUPERSEDEs (same identity, different value) pass a HITL gate first — a
 * supervision affordance, not a security boundary (headless ≡ auto).
 */
export type MemoryWritesMode = "off" | "candidate" | "auto" | "ask"

export interface MemoryContext {
  readonly store: MemoryStoreLike
  readonly namespace: string
  readonly writes: MemoryWritesMode
  readonly defined: {
    readonly kind: MemoryKindLike
    readonly scope: readonly string[]
    readonly identity?: readonly string[]
  }
  /** The route's defineMemory() zod schema — exposed as the `remember` tool's `data` shape so the model knows what to pass. */
  readonly schema?: unknown
  readonly validate: (
    data: unknown,
  ) =>
    | { readonly ok: true; readonly value: Record<string, unknown> }
    | { readonly ok: false; readonly errors: string }
  readonly now: () => string
  readonly indexMaxEntries?: number
  /**
   * Set when a dimension the route's `memory.ts` declares has no value for
   * this request (no `user` for an anonymous caller, say): the reason, as the
   * model should read it. The memory tools answer with it and the memory index
   * is empty — the request never reads or writes a namespace it was not given.
   */
  readonly unavailable?: string
  /** The resolved embedder when vector recall is enabled; the capability embeds
   *  writes + queries through it. Absent → keyword-only. */
  readonly embedder?: Embedder
  /** Hybrid recall tuning threaded through to the store's search. All fields
   *  optional/defaulted; absent → store defaults. */
  readonly vector?: {
    readonly weights?: { readonly keyword?: number; readonly vector?: number }
    readonly rrfK?: number
    readonly vectorK?: number
    readonly recencyWeight?: number
    readonly confidenceWeight?: number
  }
}

/**
 * Minimal SYNC filesystem facade for capability markers. Sync because
 * `promptFragment.render()` is synchronous (called per model turn) — the
 * async `FilesystemBackend` cannot serve it. The node implementation lives in
 * the cli layer so that markers can drop their own `node:fs` imports (keeping
 * `node:fs` OUT of @b4run/core's capability graph so edge bundles stay
 * clean); edge entries simply omit it, and markers must detect-false /
 * render-empty when it is absent.
 */
export interface MarkerFs {
  /** false on any error — never throws. */
  existsSync(path: string): boolean
  /**
   * true only when the path exists and is a directory; false on any error —
   * never throws. Needed by the skills marker's directory probe (a size-based
   * probe can't distinguish dirs from files).
   */
  isDirectorySync(path: string): boolean
  /** Byte size, or undefined on any error — never throws. */
  statSizeSync(path: string): number | undefined
  /**
   * UTF-8 content, or undefined on any error — never throws.
   * `promptFragment.render()` runs uncaught inside the model-turn path, so a
   * throwing read would abort the turn; the whole facade is uniformly
   * fail-closed.
   */
  readFileSync(path: string): string | undefined
  /** Entry names (files+dirs), [] on any error — never throws. */
  readdirSync(path: string): readonly string[]
}

export interface CapabilityMarkerContext {
  readonly routeManifest: RouteManifest
  readonly descriptor: B4Agent | undefined
  readonly subagentRegistry?: readonly ResolvedSubagent[]
  /**
   * Already-constructed backends for this run (a sandbox's, or the app's
   * `config.backends`). Takes precedence over `backendFactories`.
   */
  readonly backends?: {
    readonly filesystem?: FilesystemBackend
    readonly exec?: ExecBackend
  }
  /**
   * How to construct a backend when no instance was supplied above. Core owns
   * no node backend of its own — `localExec`/`localFilesystem` live in
   * `@b4run/workspace/node` and would drag `node:child_process`, `node:fs`
   * and friends into every graph that imports a capability marker. The node
   * runtime (`@b4run/cli`'s boot fallbacks) supplies them here; an edge
   * runtime supplies `backends` instead, or neither — in which case a
   * workspace tool invocation fails loudly rather than silently reaching for
   * a filesystem that is not there. Called at most once per contribution, and
   * only when a tool that needs that backend actually runs.
   */
  readonly backendFactories?: {
    readonly filesystem?: () => FilesystemBackend
    readonly exec?: () => ExecBackend
  }
  /**
   * Sync fs facade for marker detect/load/render file access. Absent on
   * runtimes with no filesystem (edge) — markers MUST treat absence as
   * "no marker files exist". Always the HOST filesystem, even when the route
   * runs with sandbox backends — markers that must respect a sandbox should
   * consult `workspaceRoot` (this preserves current behavior: markers have
   * always read host files). Paths are caller-trusted and never
   * model-controlled — no path-jail is applied (contrast with
   * `FilesystemBackend`'s jailed contract).
   */
  readonly markerFs?: MarkerFs
  readonly permissions?: PermissionsStore
  /** Absolute path to the B4.run app root. Capabilities should resolve app-relative paths (e.g. workspace/) against this, NOT process.cwd(). */
  readonly appRoot: string
  /**
   * When set, the workspace root path INSIDE a sandbox (e.g. "/workspace").
   * Capabilities use this in place of `<appRoot>/workspace` and skip the host
   * `existsSync` gate, since the directory lives in the sandbox, not on the host.
   */
  readonly workspaceRoot?: string
  readonly memory?: MemoryContext
  /**
   * The app's resolved `agentsMd` config (see `B4Config.agentsMd`). Absent
   * means the default: `workspace/AGENTS.md` is injected as writable memory.
   * `writable: false` makes the agents-md marker inject it as read-only
   * guidance instead.
   */
  readonly agentsMd?: { readonly writable: boolean }
}

export interface B4ToolDefinition {
  /** Internal: permission wrappers defer execution-start reporting until their checks pass. */
  readonly b4ExecutionGated?: true
  readonly description?: string
  readonly name: string
  readonly run: (
    input: unknown,
    context: {
      readonly middleware?: Readonly<Record<string, unknown>>
      readonly principal?: import("@b4run/sdk").B4Principal
      readonly signal: AbortSignal
      // Optional here because pre-wrap invokers (langchain tool-converter/loop)
      // omit it; the cli's prepareRouteExecution wrapper guarantees it at
      // runtime, which is why the author-facing B4ToolContext requires it.
      readonly fs?: WorkspaceFs
      readonly workspace?: import("@b4run/sdk").WorkspaceContext
      // Live per-call runtime identity, forwarded by the langchain tool-converter
      // from config.configurable. Optional because pre-wrap/legacy invokers omit
      // it. Read by the argument-constraint wrapper to build ConstraintContext.
      readonly threadId?: string
      readonly params?: Readonly<Record<string, string>>
      /**
       * The provider's id for this call, stable across LangGraph's re-execution
       * of an interrupted tool node. Absent when the tool is invoked outside a
       * model tool call.
       */
      readonly toolCallId?: string
      /**
       * How this call reads while it runs — its tool's `display.icon` and
       * `display.running` label, prepared before permission checks. A permission
       * gate that parks the call puts it on the interrupt, so a thread
       * restored from the checkpoint shows the same label. Absent when the
       * tool has no display or the call has no `toolCallId`.
       */
      readonly step?: {
        readonly icon?: import("@b4run/sdk").ToolDisplayIcon
        readonly label?: string
      }
      /**
       * Receives how a permission gate answered this call (`once`, `always`,
       * `deny`) when one ran interactively; the runtime persists it on the
       * call's step. Absent outside the runtime's converter.
       */
      readonly onGateDecision?: (decision: GateDecision) => void
      /** Internal runtime signal, awaited after permission checks and before actual execution. */
      readonly onExecutionStart?: () => Promise<void>
    },
  ) => Promise<unknown> | unknown
  readonly schema?: unknown
  /** How a call of this tool reads to a person; see `ToolDisplay` in `@b4run/sdk`. */
  readonly display?: import("@b4run/sdk").ToolDisplay
  /**
   * End the run on this tool's successful result instead of handing control
   * back to the model for another turn. For an agent whose answer is what the
   * tool produced, this skips a model turn whose only job would be to say so.
   * A failed call (the tool threw, or its arguments failed the schema) goes
   * back to the model like any other tool error, so it can retry.
   */
  readonly returnDirect?: boolean
  /**
   * Set by `createClientToolStub` only. The tool is the server-side stub of a
   * client-provided tool: it writes its own (client-kind) row in the tool-call
   * record before it parks, so a backend adapter must NOT issue a server-kind
   * row for it. Never set this on an authored or capability tool.
   */
  readonly clientTool?: true
}

export interface PromptFragment {
  readonly placement: "after_user_prompt"
  /**
   * Render this fragment given the current state of the agent's channels.
   * Called every model turn so the rendered text can reflect live state
   * (e.g., the current todos list is re-injected each turn).
   */
  readonly render: (state: Readonly<Record<string, unknown>>) => string
  /** Fingerprint of load-time data captured by the render closure. */
  readonly cacheKey?: string
  /** Optional live renderer used by async agent prompt composition. */
  readonly renderAsync?: (state: Readonly<Record<string, unknown>>) => Promise<string>
  /**
   * Every tool this fragment's text names. The runtime uses the fragment only
   * for an agent that has all of them; see `promptFragmentForTools`.
   */
  readonly namesTools?: readonly string[]
  /**
   * What to use instead for an agent that lacks one of `namesTools`. Omit it
   * when the text is no use without the tools: the fragment is then dropped.
   */
  readonly withoutTools?: PromptFragment
}

export interface StreamTransformerInput {
  readonly toolName: string
  readonly toolOutput: unknown
  /**
   * Model/provider tool-call id (logical identity) of the execution that
   * produced `toolOutput`, when the runtime has one — the same id the root
   * AG-UI `TOOL_CALL_*` events are keyed by, never the adapter's internal
   * execution run id (e.g. LangChain's `run_id`). Optional: adapters omit
   * the field rather than passing an empty string when they cannot supply
   * one, and consumers should treat an empty string as absent too, the same
   * as a missing field — a transformer that reads this must tolerate both.
   */
  readonly toolCallId?: string
}

export interface StreamTransformerOutput {
  readonly event: string
  readonly data: unknown
}

export interface StreamTransformer {
  readonly observes: "tool_result"
  readonly transform: (
    input: StreamTransformerInput,
  ) => Iterable<StreamTransformerOutput> | AsyncIterable<StreamTransformerOutput>
}

export interface CapabilityContribution {
  readonly tools?: ReadonlyArray<B4ToolDefinition>
  readonly stateFields?: ReadonlyArray<ResolvedStateField>
  readonly promptFragment?: PromptFragment
  readonly streamTransformers?: ReadonlyArray<StreamTransformer>
  readonly subagentRegistry?: readonly ResolvedSubagent[]
}

export interface CapabilityMarker {
  readonly name: string
  readonly detect: (routeDir: string, context: CapabilityMarkerContext) => Promise<boolean>
  readonly load: (
    routeDir: string,
    context: CapabilityMarkerContext,
  ) => Promise<CapabilityContribution>
}
