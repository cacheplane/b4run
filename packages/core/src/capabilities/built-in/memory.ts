import type { ToolDisplay } from "@b4run/sdk"
import { sha1Hex } from "@b4run/sdk/pure"
import { getConfig } from "@langchain/langgraph"
import { z } from "zod"
import { readRuntimeEnv } from "../../runtime-env.js"
import { gateCallOptions, gateMemorySupersede } from "../permission-gate.js"
import type {
  CapabilityMarker,
  MemoryContext,
  MemoryKindLike,
  MemoryRecordLike,
  PromptFragment,
} from "../types.js"
import { resolveTimeExpr } from "./time-expr.js"

// A provider call ID can be absent or reused on another turn. The graph
// task survives interrupt replay and separates otherwise identical turns.
function memoryOperationId(ctx?: { readonly threadId?: string; readonly toolCallId?: string }) {
  let task: unknown
  try {
    task = getConfig()?.configurable?.__pregel_task_id
  } catch {
    // Direct capability callers may run outside a graph.
  }
  return typeof task === "string" && task.length
    ? JSON.stringify(["task", ctx?.threadId, task, ctx?.toolCallId])
    : ctx?.toolCallId
      ? JSON.stringify(["tool", ctx.threadId, ctx.toolCallId])
      : undefined
}

/** What `recall` returns when nothing matches; the display reads it too. */
const NO_MEMORIES = "(no memories found)"

export const MEMORY_DISPLAY = {
  recall: {
    icon: "memory",
    running: (input: { query?: string }) =>
      input.query ? `Recalling “${input.query}”` : "Checking memory",
    done: (_input: unknown, output: unknown) => {
      const result = (output as { result?: unknown } | undefined)?.result
      return result === NO_MEMORIES ? "Checked memory, nothing relevant" : "Checked memory"
    },
  },
  remember: {
    icon: "memory",
    running: () => "Remembering this",
    done: () => "Remembered this",
  },
} satisfies Record<string, ToolDisplay>

const DEFAULT_SEMANTIC_IDENTITY = ["subject", "predicate"] as const

// The valid memory kinds, surfaced to the MODEL via the recall schema's enum.
// `satisfies` proves every listed member IS a MemoryKindLike (a typo won't
// compile); the `_AllKindsListed` line proves the reverse — every MemoryKindLike
// is listed — so the pair keeps this in lockstep with the union in ../types.js.
const MEMORY_KINDS = [
  "semantic",
  "episodic",
  "procedural",
  "reflection",
] as const satisfies readonly MemoryKindLike[]
type _AllKindsListed = MemoryKindLike extends (typeof MEMORY_KINDS)[number] ? true : never
const _allKindsListed: _AllKindsListed = true
void _allKindsListed
// Belt to the schema's suspenders: run() casts its input without trusting
// upstream validation, so re-check membership before touching the store.
const isMemoryKind = (k: string): k is MemoryKindLike =>
  (MEMORY_KINDS as readonly string[]).includes(k)

/**
 * Shared `since`/`until` guidance. A model does not know today's date, and asked
 * a question like "what did you work on last week?" it will confidently invent an
 * ABSOLUTE window from around its training cutoff — observed live: a 2026 store
 * queried with `since: "2023-10-02", until: "2023-10-09"`, which matched nothing
 * and produced a flat "I have no memories of that". The failure is silent (an
 * empty result is indistinguishable from an empty store), so the schema steers to
 * the relative form, which `resolveTimeExpr` anchors to the request clock, and
 * says plainly that no bound at all beats a guessed one.
 * Pinned by "steers the model away from guessed absolute time windows"
 * (memory-capability-recall.test.ts).
 */
const TIME_BOUND_GUIDANCE =
  'Use a RELATIVE offset ("-24h", "-7d", "-30d"), which is resolved against the current time. ' +
  "You do NOT know today's date: an absolute ISO timestamp you guessed will silently match " +
  "nothing. Omit this unless the user asked for a specific time range — recall is already " +
  "ranked by recency."

// A route's defineMemory() schema arrives as `unknown` (loaded via dynamic
// import, validated structurally). Module-scoped (no closure deps) so it isn't
// recreated on every load(). A non-Zod value must NOT be handed to z.object()
// as the remember tool's `data` shape — it would blow up opaquely at use time.
const isZodSchema = (s: unknown): s is z.ZodTypeAny =>
  typeof s === "object" &&
  s !== null &&
  typeof (s as { safeParse?: unknown }).safeParse === "function"

/**
 * Long-term memory (L3): contributes `recall` and `remember` tools backed by a
 * typed, namespaced memory store, plus a memory-index prompt fragment listing
 * the in-scope memories the agent can recall. Activated only when the CLI
 * supplies context.memory (i.e. the route has a memory.ts). Deterministic: no
 * Date.now()/new Date(); timestamps come from context.memory.now().
 */
export function createMemoryMarker(): CapabilityMarker {
  return {
    name: "memory",
    detect: async (_routeDir, context) => context.memory !== undefined,
    load: async (_routeDir, context) => {
      const mem = context.memory
      if (!mem) return {}
      const permissions = context.permissions
      // An unscoped request (see MemoryContext.unavailable) reads nothing.
      let indexEntries = mem.unavailable === undefined ? await loadIndexEntries(mem) : []
      // Tool input schemas exposed to the MODEL (so it knows what to pass). The
      // `remember.data` shape is the route's own defineMemory() zod schema; without
      // this the model calls remember/recall with the wrong/empty args and writes
      // are rejected by validate(). Guarded (see isZodSchema) so a non-Zod value
      // falls back to a permissive map instead of failing opaquely.
      const routeDataSchema: z.ZodTypeAny = isZodSchema(mem.schema)
        ? mem.schema
        : z.record(z.string(), z.unknown())
      const rememberSchema = z.object({
        data: routeDataSchema,
        content: z
          .string()
          .describe("A short human-readable summary of this memory (what you'd recall)."),
        tags: z.array(z.string()).optional().describe("Optional tags to filter on later."),
        confidence: z.number().min(0).max(1).optional(),
      })
      const recallSchema = z.object({
        query: z.string().optional().describe("Keywords to match against stored memories."),
        kind: z.enum(MEMORY_KINDS).optional().describe("Filter by memory kind."),
        tags: z.array(z.string()).optional(),
        limit: z.number().int().positive().optional(),
        since: z
          .string()
          .optional()
          .describe(`Inclusive lower bound on when the memory happened. ${TIME_BOUND_GUIDANCE}`),
        until: z
          .string()
          .optional()
          .describe(`Exclusive upper bound on when the memory happened. ${TIME_BOUND_GUIDANCE}`),
      })

      const recall = {
        name: "recall",
        description: "Recall typed long-term memories by keyword/kind/tags.",
        schema: recallSchema,
        display: MEMORY_DISPLAY.recall,
        run: async (input: unknown) => {
          const q = (input ?? {}) as {
            query?: string
            kind?: string
            tags?: string[]
            limit?: number
            since?: string
            until?: string
          }
          // An unknown kind can never match a stored row — answer directly
          // instead of passing an out-of-contract string to the store.
          let kind: MemoryKindLike | undefined
          if (q.kind) {
            if (!isMemoryKind(q.kind)) return { result: NO_MEMORIES }
            kind = q.kind
          }
          const now = mem.now()
          // Resolve since/until (ISO or relative "-24h") against the request
          // clock. A parse failure is a MODEL mistake — return the actionable
          // message as the tool result (never throw) so it can self-correct.
          let since: string | undefined
          let until: string | undefined
          try {
            if (q.since) since = resolveTimeExpr(q.since, now)
            if (q.until) until = resolveTimeExpr(q.until, now)
          } catch (err) {
            return { result: err instanceof Error ? err.message : String(err) }
          }
          // Embed the query for the hybrid keyword+vector path when an embedder
          // is configured. Embed FAILURE degrades to keyword-only — never throw,
          // so a flaky/offline embedder can't break recall.
          let queryVec: Float32Array | undefined
          if (mem.embedder && q.query) {
            try {
              ;[queryVec] = await mem.embedder.embed([q.query])
            } catch (err) {
              // Gated: silent embed failures are an ops footgun (user thinks
              // vector recall works while every embed errors). Mirrors the
              // summarization hook's B4_DEBUG_SUMMARIZATION convention.
              if (readRuntimeEnv("B4_DEBUG_MEMORY") === "1") {
                console.warn(
                  `[b4:memory] recall embed failed, falling back to keyword-only: ${String(err)}`,
                )
              }
              queryVec = undefined
            }
          }
          const rows = await mem.store.search({
            namespace: mem.namespace,
            ...(q.query ? { query: q.query } : {}),
            ...(kind ? { kind } : {}),
            ...(q.tags ? { tags: q.tags } : {}),
            ...(since ? { since } : {}),
            ...(until ? { until } : {}),
            limit: q.limit ?? 8,
            // Recency reference for ranked recall — the per-request timestamp,
            // NOT Date.now() (determinism rule; see module docblock).
            now,
            ...(queryVec && mem.embedder
              ? {
                  queryEmbedding: queryVec,
                  embedderId: mem.embedder.id,
                  vector: mem.vector,
                }
              : {}),
          })
          // Wrap in {result} so the langchain bridge uses the string verbatim as
          // the ToolMessage content; a bare string hits unwrapToolResult's
          // JSON.stringify path, quoting it and escaping the newlines below.
          if (rows.length === 0) return { result: NO_MEMORIES }
          return {
            result: rows.map((r) => `${r.id}: ${r.content}`).join("\n"),
          }
        },
      }

      const remember = {
        name: "remember",
        description: "Store a typed long-term memory for later recall.",
        schema: rememberSchema,
        display: MEMORY_DISPLAY.remember,
        run: async (
          input: unknown,
          ctx?: { readonly toolCallId?: string; readonly threadId?: string },
        ) => {
          const inp = (input ?? {}) as {
            data?: unknown
            content?: string
            tags?: string[]
            confidence?: number
          }
          const validated = mem.validate(inp.data)
          // All returns below wrap in {result} — see the recall tool's note.
          if (!validated.ok) return { result: `Rejected: ${validated.errors}` }
          const data = validated.value

          // Per-kind write policy. Core cannot import @b4run/memory (its
          // barrel pulls node:sqlite), so the policy is inlined: semantic →
          // reconcile, episodic/reflection → append, procedural → not yet wired.
          // Mirrored in packages/memory/src/reconcile.ts writePolicyFor — keep in sync.
          if (mem.defined.kind === "procedural") {
            return {
              result: `memory kind '${mem.defined.kind}' is not yet wired (semantic, episodic and reflection are)`,
            }
          }
          // Reflection insights ACCUMULATE (a later insight never contradicts an
          // earlier one), so they append exactly like episodes; superseding
          // stale insights is a future concern.
          const append = mem.defined.kind === "episodic" || mem.defined.kind === "reflection"
          const identityKeys = mem.defined.identity ?? DEFAULT_SEMANTIC_IDENTITY
          const now = mem.now()

          // id is DATA-derived so contradicting values (same identity, different
          // value) get distinct ids and can coexist as active/superseded rows.
          // Append kinds additionally hash the request timestamp: identical
          // episodic data on different runs is DIFFERENT events, and put() is
          // an id-keyed upsert in the real stores — same-id appends would
          // silently collapse into one row.
          const id = `memory_${sha1Hex(
            `${mem.namespace}|${JSON.stringify(data)}${append ? `|${now}` : ""}`,
          ).slice(0, 16)}`

          // "ask" shares auto's write semantics; only its SUPERSEDE branch gates.
          // Append kinds never supersede, so in "ask" mode no gate ever fires
          // for them — episodic writes land silently, exactly like "auto".
          const autoLike = mem.writes === "auto" || mem.writes === "ask"
          const status = autoLike ? "active" : "candidate"
          const content =
            typeof inp.content === "string" && inp.content.length > 0
              ? inp.content
              : JSON.stringify(data)
          const confidence = typeof inp.confidence === "number" ? inp.confidence : 1
          const tags = inp.tags ?? []

          const record: MemoryRecordLike = {
            id,
            kind: mem.defined.kind,
            namespace: mem.namespace,
            content,
            data,
            source: { type: "tool", id: "remember" },
            confidence,
            tags,
            status,
            createdAt: now,
            updatedAt: now,
            // Append kinds record WHEN the event happened (the request time —
            // same clock as createdAt/updatedAt above). No expiresAt: TTL for
            // agent-authored episodes is the store-level prune's business.
            ...(append ? { effectiveAt: now } : {}),
          }

          if (!mem.store.remember)
            throw new Error("Remember requires a transactional memory writer")
          const embedder = mem.embedder
          const operationId = memoryOperationId(ctx)
          const outcome = await mem.store.remember(record, {
            identityKeys,
            ...(operationId ? { operationId } : {}),
            ...(embedder
              ? {
                  embed: async () => {
                    try {
                      const [embedding] = await embedder.embed([content])
                      if (embedding) return { embedding, embeddingModel: embedder.id }
                    } catch (error) {
                      if (readRuntimeEnv("B4_DEBUG_MEMORY") === "1")
                        console.warn(
                          "[b4:memory] remember embed failed, storing keyword-only: " +
                            String(error),
                        )
                    }
                    return undefined
                  },
                }
              : {}),
            ...(mem.writes === "ask"
              ? {
                  authorize: async (target: MemoryRecordLike, proposal: string) => {
                    await permissions?.load()
                    return gateMemorySupersede(
                      permissions,
                      {
                        namespace: mem.namespace,
                        identity: identityKeys.map((k) => String(data[k] ?? "")).join(" / "),
                        replayable: operationId !== undefined,
                        oldId: target.id,
                        oldContent: target.content,
                        newContent: content,
                        proposal,
                      },
                      gateCallOptions(ctx),
                    )
                  },
                }
              : {}),
          })
          switch (outcome.action) {
            case "stored":
              return { result: `Stored memory ${outcome.id}.` }
            case "candidate":
              return { result: `Stored memory candidate ${outcome.id} (pending approval).` }
            case "updated":
              return { result: `Updated memory ${outcome.id}.` }
            case "already_active":
              return { result: `Memory ${outcome.id} is already active.` }
            case "superseded":
              return { result: `Superseded ${outcome.previousId} with ${outcome.id}.` }
            case "denied":
              return {
                result: `Kept existing memory ${outcome.id} ("${outcome.content}"); your contradicting value was not stored (${outcome.reason}).`,
              }
          }
        },
      }

      // Fingerprint the snapshot captured at load time for callers that cache
      // materialized agents. renderAsync below handles longer-lived prepared
      // child graphs that do not pass through materialization again.
      const indexCacheKey =
        indexEntries.length === 0
          ? "memory:empty"
          : `memory:${sha1Hex(indexEntries.map((r) => `${r.id}@${r.updatedAt}`).join("\n")).slice(
              0,
              16,
            )}`

      const indexFragment = (header: string): PromptFragment => ({
        placement: "after_user_prompt",
        cacheKey: indexCacheKey,
        render: () => renderIndexEntries(indexEntries, header),
        renderAsync: async () => {
          const refreshed = await loadIndexEntries(mem)
          indexEntries = refreshed
          return renderIndexEntries(refreshed, header)
        },
      })
      const promptFragment: PromptFragment = {
        ...indexFragment(MEMORY_INDEX_HEADER),
        namesTools: ["recall"],
        withoutTools: indexFragment(MEMORY_INDEX_HEADER_WITHOUT_RECALL),
      }

      const tools = mem.writes === "off" ? [recall] : [recall, remember]
      if (mem.unavailable !== undefined) {
        // Fail closed, and say so: the tools stay offered (the route's prompt
        // may tell the model to use them) but answer with the reason instead
        // of touching the store, and there is no index to render.
        const reason = mem.unavailable
        return {
          tools: tools.map((tool) => ({ ...tool, run: async () => ({ result: reason }) })),
        }
      }
      return { tools, promptFragment }
    },
  }
}

function loadIndexEntries(mem: MemoryContext) {
  return mem.store.search({
    namespace: mem.namespace,
    status: "active",
    limit: mem.indexMaxEntries ?? 20,
    // Keep the index and recall views consistent by filtering expired rows
    // against the live clock supplied by the runtime.
    now: mem.now(),
  })
}

const MEMORY_INDEX_HEADER =
  "# Long-Term Memory\n\nThese memories are available — call `recall({ query })` to load full details before relying on them."
/** For an agent without `recall`: each line is all it can see of the memory. */
const MEMORY_INDEX_HEADER_WITHOUT_RECALL =
  "# Long-Term Memory\n\nThese memories are available. Long ones are cut short here, so do not guess at the missing text."

function renderIndexEntries(
  entries: Awaited<ReturnType<typeof loadIndexEntries>>,
  header: string,
): string {
  if (entries.length === 0) return ""
  const lines = entries.map((r) => `- ${r.id}: ${r.content.slice(0, 80)}`).join("\n")
  return `${header}\n\n${lines}`
}
