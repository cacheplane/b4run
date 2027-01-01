import { AsyncLocalStorageProviderSingleton } from "@langchain/core/singletons"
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
    current = causeOf(current)
  }
  return undefined
}

/** Counts the requests each model call sends, from the failures LangChain reports. */
export interface ModelRequestCounter {
  /** The chat model's `onFailedAttempt`: called once per failed request. */
  readonly onFailedAttempt: (error: unknown) => unknown
  /** Start counting one model call. */
  readonly begin: () => ModelCallCount
}

export interface ModelCallCount {
  /** Count the requests `call` sends, and no other call's. */
  readonly run: <T>(call: () => Promise<T>) => Promise<T>
  /** How many requests it took to fail with `error`, when that is known. */
  readonly attempts: (error: unknown) => number | undefined
}

interface CallState {
  failed: number
  last?: unknown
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
 *
 * LangChain passes that handler only the error, so the call it belongs to
 * comes from async context. The storage is a second instance of the class
 * LangGraph installed, because importing `node:async_hooks` here would put it
 * in the edge bundle. Where none is installed, attempts go uncounted.
 */
export function createModelRequestCounter(provider: string): ModelRequestCounter | undefined {
  if (UNCOUNTED_PROVIDERS.has(provider)) return undefined
  const { onFailedAttempt: decide } = new AsyncCaller({}) as unknown as {
    onFailedAttempt?: (error: unknown) => unknown
  }
  if (typeof decide !== "function") return undefined
  const Storage = AsyncLocalStorageProviderSingleton.getInstance().constructor as new () => {
    getStore(): CallState | undefined
    run<T>(state: CallState, callback: () => T): T
  }
  const calls = new Storage()
  const probe: CallState = { failed: 0 }
  if (calls.run(probe, () => calls.getStore()) !== probe) return undefined
  return {
    onFailedAttempt: (error) => {
      const state = calls.getStore()
      if (state) {
        state.failed++
        state.last = error
      }
      return decide(error)
    },
    begin: () => {
      const state: CallState = { failed: 0 }
      return {
        run: (call) => calls.run(state, call),
        attempts: (error) => {
          // Either nothing was sent, or the first request was answered and then
          // dropped mid-stream. LangChain reports neither, so neither is counted.
          if (state.failed === 0) return undefined
          // A later request that was answered and then dropped is one more.
          return wraps(error, state.last) ? state.failed : state.failed + 1
        },
      }
    },
  }
}

function wraps(error: unknown, inner: unknown): boolean {
  let current = error
  for (let depth = 0; depth < MAX_CAUSE_DEPTH; depth++) {
    if (current === inner) return true
    if (typeof current !== "object" || current === null) return false
    current = causeOf(current)
  }
  return false
}

/** Never throws: this reads errors on their way to being rethrown. */
function causeOf(error: object): unknown {
  try {
    return (error as { cause?: unknown }).cause
  } catch {
    return undefined
  }
}
