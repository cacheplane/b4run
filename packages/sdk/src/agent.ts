import type { BuiltInToolsConfig } from "./built-in-tools.js"
import type { KnownModelId } from "./known-model-ids.js"
import type { ModelProviderId } from "./model-provider.js"

const B4_AGENT: unique symbol = Symbol.for("b4.agent") as unknown as typeof B4_AGENT

declare const brand: unique symbol

/**
 * How an agent route retries a failed model call. Each model call in the
 * tool loop retries on its own; B4.run never restarts the run, so tools don't
 * run twice and streamed tokens are never sent again. See docs/retry.
 */
export interface RetryConfig {
  /**
   * Attempts per model call, counting the first. Default `3`; `1` sends each
   * call once. Becomes the chat model's `maxRetries` (`maxAttempts - 1`),
   * which covers server errors, network errors and rate limits with a short
   * `Retry-After`, and also caps B4.run's retries of a capacity rate limit.
   * The route's summarization model gets the same `maxRetries`.
   */
  readonly maxAttempts?: number
  /**
   * Milliseconds before the first retry of a capacity rate limit (a 429 with
   * no `Retry-After`); doubles each retry, plus up to 500ms of jitter, capped
   * at 10 seconds. Default `1000`. A 429 whose `Retry-After` is over 60
   * seconds (LangChain waits out shorter ones itself) isn't retried: the
   * error surfaces at once, keeping the wait in `retryAfterMs`. LangChain's
   * own backoff for other errors is fixed and doesn't read it.
   */
  readonly baseDelay?: number
}

export interface ConstraintContext {
  readonly toolName: string
  readonly routeId: string
  readonly threadId?: string
  readonly signal: AbortSignal
  /** Route params in scope (e.g. tenant) when the route is parameterized. */
  readonly params?: Readonly<Record<string, string>>
}

export type ConstraintVerdict = true | string | { readonly approve: true; readonly reason?: string }

export type ConstraintPredicate = (
  args: unknown,
  ctx: ConstraintContext,
) => ConstraintVerdict | Promise<ConstraintVerdict>

/**
 * One `tools.approve` entry. A bare tool name prompts per call until someone
 * answers "always" (or the permissions config allows the tool). The object
 * form with `allowAlways: false` prompts on EVERY call: no standing approval
 * can exist for the tool — an allow rule for it is ignored, the prompt offers
 * only "once" and "deny", and an "always" answer is treated as "once" with
 * nothing persisted. Use it for tools whose effect is per-call (filing,
 * sending, paying), especially behind a shared permissions store.
 */
export type ApproveEntry = string | { readonly tool: string; readonly allowAlways: false }

/** A `tools.approve` entry in its one normalized shape. */
export interface NormalizedApproveEntry {
  readonly tool: string
  /** `false` only for an entry written `{ tool, allowAlways: false }`. */
  readonly allowAlways: boolean
}

/**
 * Normalize `tools.approve` entries (bare names and `{ tool, allowAlways }`)
 * to one shape. Only `allowAlways: false`, exactly, opts out of standing
 * approvals; any other object keeps today's behavior.
 */
export function normalizeApproveEntries(
  entries: readonly ApproveEntry[] | undefined,
): readonly NormalizedApproveEntry[] {
  return (entries ?? []).map((entry) =>
    typeof entry === "string"
      ? { tool: entry, allowAlways: true }
      : { tool: entry.tool, allowAlways: entry.allowAlways !== false },
  )
}

export interface ToolScope {
  readonly allow?: readonly string[]
  readonly deny?: readonly string[]
  /**
   * Tools that require human approval per call (HITL interrupt) unless
   * pre-approved via permissions allow.tool or a persisted "always" decision.
   * Name-level: the prompt shows the call's args, but the decision covers the
   * tool name. Write `{ tool: "name", allowAlways: false }` instead of the
   * bare name to require approval on EVERY call: allow rules are ignored for
   * it, the prompt offers only "once"/"deny", and an "always" answer counts
   * as "once" and persists nothing. See docs/permissions.
   */
  readonly approve?: readonly ApproveEntry[]
  /**
   * Per-call argument constraints: a predicate per tool name, run at call time
   * against the model's arguments. Return `true` to allow, a string to deny
   * (returned as the tool result), or `{ approve: true }` to escalate to a HITL
   * approval prompt. Predicate bodies are not statically validated — only the
   * tool names are. See docs/permissions.
   */
  readonly constrain?: Readonly<Record<string, ConstraintPredicate>>
}

export type SubagentMap = Readonly<Record<string, B4Agent>>

export interface DelegationRequest {
  readonly input: string
}

export interface DelegationContext {
  readonly parentRouteId: string
  readonly subagentName: string
  readonly subagentRouteId: string
  readonly threadId?: string
  readonly params?: Readonly<Record<string, string>>
  readonly signal: AbortSignal
}

export type DelegationVerdict = true | string | { readonly approve: true; readonly reason?: string }

export type DelegationConstraintPredicate = (
  request: DelegationRequest,
  context: DelegationContext,
) => DelegationVerdict | Promise<DelegationVerdict>

export type DelegationRule =
  | { readonly action: "allow" }
  | { readonly action: "deny"; readonly reason?: string }
  | { readonly action: "approve"; readonly reason?: string }
  | { readonly action: "constrain"; readonly predicate: DelegationConstraintPredicate }

export type DelegationRules<Name extends string> = [Name] extends [never]
  ? Readonly<Record<string, never>>
  : Partial<Record<Name, DelegationRule>>

export interface DelegationConfig<Name extends string> {
  readonly default?: "allow" | "deny" | "approve"
  readonly rules?: DelegationRules<Name>
}

/**
 * OpenAI reasoning controls, applied when the route resolves to the `openai`
 * provider. `effort` is the request's reasoning effort. `summary` asks the
 * Responses API to stream a summary of the model's reasoning; setting it
 * switches the route to the Responses API and is what makes reasoning text
 * reach clients (AG-UI `REASONING_*`).
 *
 * Supported effort values (per OpenAI docs):
 *   - "none"    — disable reasoning entirely (gpt-5.1+ only)
 *   - "minimal" — fastest, smallest reasoning budget
 *   - "low"     — light reasoning
 *   - "medium"  — default for models before gpt-5.1
 *   - "high"    — deeper reasoning; recommended for tool-use-heavy agents
 *   - "xhigh"   — gpt-5.1-codex-max and later only
 */
export interface OpenAIReasoningConfig {
  readonly effort?: "none" | "minimal" | "low" | "medium" | "high" | "xhigh"
  readonly summary?: "auto" | "concise" | "detailed"
}

/**
 * Anthropic extended thinking, applied when the route resolves to the
 * `anthropic` provider. `budgetTokens` (a whole number of at least 1024)
 * enables thinking with that budget; the thinking text streams to clients.
 */
export interface AnthropicReasoningConfig {
  readonly budgetTokens: number
}

/**
 * Reasoning controls, keyed by provider. Only the sub-object for the route's
 * resolved provider is read; a sub-object for another provider fails the route
 * when its model is built, so a misplaced setting is never silently ignored.
 */
export interface ReasoningConfig {
  readonly openai?: OpenAIReasoningConfig
  readonly anthropic?: AnthropicReasoningConfig
}

export interface B4Agent<Subagents extends SubagentMap = SubagentMap> {
  readonly [brand]: "B4Agent"
  readonly delegation?: DelegationConfig<Extract<keyof Subagents, string>>
  readonly description?: string
  readonly model: string
  readonly provider?: ModelProviderId
  /** Maximum output tokens per model call, including provider-counted reasoning tokens. */
  readonly maxOutputTokens?: number
  /** Provider-managed tools, executed by the resolved provider rather than application handlers. */
  readonly builtInTools?: BuiltInToolsConfig
  readonly reasoning?: ReasoningConfig
  readonly retry?: RetryConfig
  readonly recursionLimit?: number
  readonly subagents?: Subagents
  readonly tools?: ToolScope
  readonly systemPrompt: string
}

// biome-ignore lint/complexity/noBannedTypes: {} preserves the no-registry key set as never.
export interface AgentConfig<Subagents extends SubagentMap = {}> {
  readonly delegation?: DelegationConfig<NoInfer<Extract<keyof Subagents, string>>>
  readonly description?: string
  readonly model: KnownModelId
  readonly provider?: ModelProviderId
  /**
   * Maximum output tokens for each model call, including provider-counted
   * reasoning tokens. Must be a positive safe integer. When omitted, the
   * provider's default applies. Independent of the graph's recursion limit.
   */
  readonly maxOutputTokens?: number
  /** Provider-managed tools, executed by the resolved provider rather than application handlers. */
  readonly builtInTools?: BuiltInToolsConfig
  readonly reasoning?: ReasoningConfig
  readonly retry?: RetryConfig
  /**
   * Maximum number of LangGraph super-steps for one run before it aborts with a
   * recursion error. Defaults to LangGraph's own limit (25). Raise it for deep
   * agents — e.g. a coordinator that dispatches subagents and makes many tool
   * calls — that legitimately need more steps to reach a stop condition.
   */
  readonly recursionLimit?: number
  readonly subagents?: Subagents
  readonly tools?: ToolScope
  readonly systemPrompt: string
}

/**
 * Define an agent route with a model and a system prompt.
 *
 * @param config - Set the model and system prompt, then optionally configure tools, retries or subagents.
 * @returns The agent definition to export from the route's `index.ts` file.
 * @throws An error if `maxOutputTokens` is not a positive safe integer.
 * @example
 * ```ts
 * import { agent } from "@b4run/sdk"
 *
 * export default agent({
 *   model: "gpt-5.4-mini",
 *   systemPrompt: "Cite your sources when answering research questions.",
 * })
 * ```
 */
// biome-ignore lint/complexity/noBannedTypes: {} preserves the no-registry key set as never.
export function agent<const Subagents extends SubagentMap = {}>(
  config: AgentConfig<Subagents>,
): B4Agent<Subagents> {
  if (
    config.maxOutputTokens !== undefined &&
    (!Number.isSafeInteger(config.maxOutputTokens) || config.maxOutputTokens <= 0)
  ) {
    throw new Error("agent() maxOutputTokens must be a positive safe integer.")
  }
  return {
    [B4_AGENT]: true,
    model: config.model,
    ...(config.delegation !== undefined ? { delegation: config.delegation } : {}),
    ...(config.provider !== undefined ? { provider: config.provider } : {}),
    ...(config.maxOutputTokens !== undefined ? { maxOutputTokens: config.maxOutputTokens } : {}),
    ...(config.builtInTools !== undefined ? { builtInTools: config.builtInTools } : {}),
    ...(config.reasoning ? { reasoning: config.reasoning } : {}),
    ...(config.retry ? { retry: config.retry } : {}),
    ...(config.recursionLimit !== undefined ? { recursionLimit: config.recursionLimit } : {}),
    ...(config.description !== undefined ? { description: config.description } : {}),
    ...(config.subagents !== undefined ? { subagents: config.subagents } : {}),
    ...(config.tools !== undefined ? { tools: config.tools } : {}),
    systemPrompt: config.systemPrompt,
  } as unknown as B4Agent<Subagents>
}

export function isB4Agent(value: unknown): value is B4Agent {
  return (
    typeof value === "object" &&
    value !== null &&
    B4_AGENT in value &&
    (value as Record<symbol, unknown>)[B4_AGENT] === true
  )
}
