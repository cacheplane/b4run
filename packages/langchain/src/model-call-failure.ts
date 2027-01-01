import { AsyncCaller } from "@langchain/core/utils/async_caller"

/**
 * Which model call an error came from, for the server's log.
 *
 * A provider's error names neither the model nor how often the request was
 * sent, and by the time a Run fails `createAgent` has wrapped it. The facts
 * are kept beside the error, keyed by identity, so the error itself (and so
 * anything a client or an author's code can read) is unchanged.
 */
export interface ModelCallFailure {
  /** The error as the provider package raised it, without `createAgent`'s wrappers. */
  readonly error: unknown
  readonly model: string
  /** Requests sent for this model call, over both retry layers, when they could be counted. */
  readonly attempts?: number
}

const MAX_CAUSE_DEPTH = 8
const failures = new WeakMap<object, ModelCallFailure>()

export function recordModelCallFailure(
  error: unknown,
  facts: { readonly model: string; readonly attempts?: number },
): void {
  if (typeof error !== "object" || error === null) return
  failures.set(error, { error, ...facts })
}

/** The model call `error`, or an error it wraps, came from. */
export function modelCallFailure(error: unknown): ModelCallFailure | undefined {
  let current = error
  for (let depth = 0; depth < MAX_CAUSE_DEPTH; depth++) {
    if (typeof current !== "object" || current === null) return undefined
    const failure = failures.get(current)
    if (failure) return failure
    current = (current as { cause?: unknown }).cause
  }
  return undefined
}

/** Counts the requests one chat model sends, from the failures LangChain reports. */
export interface ModelRequestCounter {
  /** The chat model's `onFailedAttempt`: called once per failed request. */
  readonly onFailedAttempt: (error: unknown) => unknown
  /** Start counting one model call; the result says how many requests it took to fail. */
  readonly start: () => (error: unknown) => number
}

/**
 * Providers whose chat requests don't go through the model's own
 * `AsyncCaller`, so it never reports their failures: `ChatMistralAI` builds a
 * caller of its own per request, and `ChatOllama` uses none.
 */
const UNCOUNTED_PROVIDERS: ReadonlySet<string> = new Set(["mistral", "ollama"])

/**
 * The count is taken through a constructor option because `ChatOpenAI` builds
 * a fresh model, with a fresh caller, each time options or tools are bound.
 * Setting `onFailedAttempt` replaces LangChain's handler, the one that decides
 * what fails fast, so that handler still runs and its verdict stands. Without
 * it there is nothing safe to install, and the attempts go uncounted.
 */
export function createModelRequestCounter(provider: string): ModelRequestCounter | undefined {
  if (UNCOUNTED_PROVIDERS.has(provider)) return undefined
  const { onFailedAttempt: decide } = new AsyncCaller({}) as unknown as {
    onFailedAttempt?: (error: unknown) => unknown
  }
  if (typeof decide !== "function") return undefined
  let failed = 0
  let last: unknown
  return {
    onFailedAttempt: (error) => {
      failed++
      last = error
      return decide(error)
    },
    start: () => {
      const before = failed
      return (error) => {
        const during = failed - before
        // A request that was answered and then dropped mid-stream failed
        // outside LangChain's retry, so it is one more than it reported.
        return during > 0 && wraps(error, last) ? during : during + 1
      }
    },
  }
}

function wraps(error: unknown, inner: unknown): boolean {
  let current = error
  for (let depth = 0; depth < MAX_CAUSE_DEPTH; depth++) {
    if (current === inner) return true
    if (typeof current !== "object" || current === null) return false
    current = (current as { cause?: unknown }).cause
  }
  return false
}
