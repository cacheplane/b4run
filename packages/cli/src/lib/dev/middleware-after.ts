import type { MiddlewareAfterHook, MiddlewareAfterRun, RejectResult } from "@b4run/sdk"
import type { StreamChunk } from "../runtime/stream-types.js"

/**
 * The error a middleware `after` rejection becomes. Thrown into the run
 * stream, so the AG-UI translator ends the run with a `RUN_ERROR` carrying
 * `message` and `code` — the same path an upstream failure takes, so nothing
 * downstream needs a new branch.
 */
export class MiddlewareAfterError extends Error {
  readonly code = "middleware_rejected"
  readonly status: number
  readonly body: unknown

  constructor(result: RejectResult) {
    super(rejectMessage(result.body))
    this.name = "MiddlewareAfterError"
    this.status = result.status
    this.body = result.body
  }
}

const DEFAULT_REJECT_MESSAGE = "The final assistant message was rejected by middleware"

function rejectMessage(body: unknown): string {
  if (typeof body === "string" && body.length > 0) return body
  if (body && typeof body === "object") {
    const record = body as { readonly message?: unknown; readonly error?: unknown }
    if (typeof record.message === "string" && record.message.length > 0) return record.message
    if (typeof record.error === "string" && record.error.length > 0) return record.error
  }
  return DEFAULT_REJECT_MESSAGE
}

/**
 * The run failed on its `after` hook once its graph had finished: every task
 * is settled, and the thread holds the words the client was shown in place of
 * the answer. So a later turn can start from that checkpoint, which it cannot
 * after a failure that cut the graph short. `cause` is what the hook raised.
 */
export class AnsweredRunError extends Error {
  constructor(override readonly cause: unknown) {
    super("The run finished, and its answer was refused")
    this.name = "AnsweredRunError"
  }
}

/** What a client is told when a hook throws: never the hook's own words. */
const HOOK_FAILED_MESSAGE = "Run execution failed"

type AfterDecision =
  | { readonly kind: "keep" }
  | { readonly kind: "replace"; readonly text: string }
  | { readonly kind: "fail"; readonly error: unknown }

async function decide(
  hook: MiddlewareAfterHook,
  run: Omit<MiddlewareAfterRun, "finalMessage">,
  finalMessage: string,
): Promise<AfterDecision> {
  try {
    const result = await hook({ ...run, finalMessage })
    if (result && "action" in result && result.action === "reject")
      return { kind: "fail", error: new MiddlewareAfterError(result) }
    if (result && "finalMessage" in result && typeof result.finalMessage === "string")
      return { kind: "replace", text: result.finalMessage }
    return { kind: "keep" }
  } catch (error) {
    return { kind: "fail", error }
  }
}

/** One run's `after` hook, asked once, for both what is saved and what is streamed. */
export interface MiddlewareAfterGuard {
  /**
   * Given to the agent's graph, which calls it before the answer reaches any
   * checkpoint: the text to save instead, or `undefined` to save the answer
   * as written. A refused answer is saved as the error the client is shown.
   */
  readonly finalizeAnswer: (text: string) => Promise<string | undefined>
  /** Apply the same decision to the run's chunks; see {@link guardChunks}. */
  apply(chunks: AsyncIterable<StreamChunk>): AsyncGenerator<StreamChunk>
}

export function createMiddlewareAfterGuard(
  hook: MiddlewareAfterHook,
  run: Omit<MiddlewareAfterRun, "finalMessage">,
): MiddlewareAfterGuard {
  let decision: AfterDecision | undefined
  return {
    async finalizeAnswer(text) {
      decision = await decide(hook, run, text)
      if (decision.kind === "keep") return undefined
      if (decision.kind === "replace") return decision.text
      return decision.error instanceof MiddlewareAfterError
        ? decision.error.message
        : HOOK_FAILED_MESSAGE
    },
    apply: (chunks) =>
      guardChunks(chunks, async (text) => {
        // A route with no agent graph never asked, so its streamed text is
        // all there is to check.
        if (!decision) return decide(hook, run, text)
        return decision.kind === "fail"
          ? { kind: "fail", error: new AnsweredRunError(decision.error) }
          : decision
      }),
  }
}

type TextChunk = Extract<StreamChunk, { readonly type: "chunk" }>

function isTextChunk(chunk: StreamChunk): chunk is TextChunk {
  return chunk.type === "chunk" && typeof (chunk as { readonly data?: unknown }).data === "string"
}

const messageEndId = (chunk: StreamChunk) => chunkMessageId(chunk, "message_end")
const annotatedMessageId = (chunk: StreamChunk) =>
  // `null` never equals a held message's id, which may be undefined.
  chunkMessageId(chunk, "message_annotations") ?? null

function chunkMessageId(chunk: StreamChunk, type: string): string | undefined {
  if (chunk.type !== type) return undefined
  const data = (chunk as { readonly data?: unknown }).data
  return data &&
    typeof data === "object" &&
    typeof (data as { messageId?: unknown }).messageId === "string"
    ? (data as { messageId: string }).messageId
    : undefined
}

/**
 * Apply a middleware `after` decision to a route's chunk stream.
 *
 * The final assistant message is only known once the run is over, and the
 * runtime streams it token by token — so with a hook defined, the text of the
 * message that MIGHT be final is held back until the stream settles. What
 * proves a message was not final is released at once: a tool call, a tool
 * result, or the first token of a later model message. Everything that is not
 * assistant text (tool frames, capability chunks) passes through immediately,
 * which means it can reach the client ahead of text the model produced
 * before it. Without a hook the handler does not wrap the stream at all.
 *
 * On `done` (or on a stream that ends without one) the decision is read, or,
 * when no agent graph asked for it, the hook runs with the buffered text. Nothing → the buffer is released as is. `{ finalMessage }` →
 * one replacement token under the same model message identity (empty means
 * no message), without the original's citations. A refusal is thrown before
 * `done`, so the run ends with `RUN_ERROR` and the client never sees the
 * rejected text. A parked turn (an `interrupt` chunk) skips the hook: its
 * final message belongs to the resume that completes it.
 */
async function* guardChunks(
  chunks: AsyncIterable<StreamChunk>,
  decideFor: (finalMessage: string) => Promise<AfterDecision>,
): AsyncGenerator<StreamChunk> {
  /** The model message currently held back: its text, and its trailing end marker if seen. */
  let held: {
    messageId: string | undefined
    text: string
    chunks: StreamChunk[]
    ended: StreamChunk | undefined
  } | null = null
  let parked = false

  const release = (): StreamChunk[] => {
    if (!held) return []
    const out = held.ended ? [...held.chunks, held.ended] : held.chunks
    held = null
    return out
  }

  const settle = async function* (done: StreamChunk | undefined): AsyncGenerator<StreamChunk> {
    if (parked) {
      yield* release()
      if (done) yield done
      return
    }
    const decision = await decideFor(held?.text ?? "")
    if (decision.kind === "fail") throw decision.error
    if (decision.kind === "replace") {
      const messageId = held?.messageId
      const ended = held?.ended
      held = null
      if (decision.text.length > 0) {
        yield { type: "chunk", data: decision.text, ...(messageId ? { messageId } : {}) }
        if (ended) yield ended
      }
    } else {
      yield* release()
    }
    if (done) yield done
  }

  for await (const chunk of chunks) {
    if (chunk.type === "done") {
      yield* settle(chunk)
      return
    }
    if (isTextChunk(chunk)) {
      const messageId = chunk.messageId
      if (held && (held.ended || held.messageId !== messageId)) {
        // A later model message means the held one was not final.
        yield* release()
      }
      held ??= { chunks: [], ended: undefined, messageId, text: "" }
      held.chunks.push(chunk)
      held.text += chunk.data as string
      continue
    }
    // Citations quote and locate the text they came with, so they share its fate.
    if (held && !held.ended && annotatedMessageId(chunk) === held.messageId) {
      held.chunks.push(chunk)
      continue
    }
    const endedId = messageEndId(chunk)
    if (endedId !== undefined) {
      if (held && held.messageId === endedId && !held.ended) {
        held.ended = chunk
      } else {
        yield chunk
      }
      continue
    }
    if (
      chunk.type === "tool_call" ||
      chunk.type === "tool_call_args" ||
      chunk.type === "tool_result"
    ) {
      // The model is not done: whatever it said before this streams live.
      yield* release()
      yield chunk
      continue
    }
    if (chunk.type === "interrupt") {
      parked = true
      yield* release()
      yield chunk
      continue
    }
    yield chunk
  }
  yield* settle(undefined)
}
