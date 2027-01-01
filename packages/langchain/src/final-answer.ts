import { AIMessage, type BaseMessage, isAIMessage } from "@langchain/core/messages"

/**
 * Decides what the run's answer becomes before anything saves it. Called once
 * when the model answers without calling a tool, and with `""` when a
 * `returnDirect` tool ended the run. `undefined` keeps the answer as written;
 * otherwise `text` is saved in its place as message `id`, and `""` saves no text.
 *
 * `source` is passed for a route's own graph or function. For an answer it
 * wrote, that is the message's id, which a changed answer keeps. `unanswered`
 * says its messages ended on someone else's, so what it streamed, if anything,
 * is the answer.
 */
export type FinalizeAnswer = (
  text: string,
  source?: { readonly id?: string } | { readonly unanswered: true },
) => Promise<{ readonly id: string; readonly text: string } | undefined>

/** Marks an answer that was replaced by nothing, so the model is not sent an empty turn. */
const SUPPRESSED_ANSWER = "b4_suppressed"

/** Some providers refuse a history with an empty assistant message in it. */
export function isSuppressedAnswer(message: BaseMessage): boolean {
  return isAIMessage(message) && message.additional_kwargs[SUPPRESSED_ANSWER] === true
}

/** The same prose the stream carries: text blocks only, whatever the provider's content shape. */
export function messageText(content: unknown): string {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return ""
  return content
    .map((block) => (block?.type === "text" && typeof block.text === "string" ? block.text : ""))
    .join("")
}

/** An answer holding only the new text, in the form every `agent()` route saves. */
export function answerMessage(id: string, text: string, original?: object): AIMessage {
  const usage = (original as Partial<AIMessage> | undefined)?.usage_metadata
  return new AIMessage({
    id,
    content: text,
    ...(usage ? { usage_metadata: usage } : {}),
    ...(text === "" ? { additional_kwargs: { [SUPPRESSED_ANSWER]: true } } : {}),
  })
}

export interface AssistantMessage {
  readonly id: string | undefined
  readonly text: string
  readonly callsTools: boolean
  /** The same message with other text, in the shape its author used. */
  withText(id: string, text: string): unknown
}

const ASSISTANT = new Set(["assistant", "ai"])

/**
 * Read an assistant message in any shape a graph or a function returns one:
 * a LangChain message from whichever copy the app installed, its serialized
 * form, a `{ role, content }` record or a `[role, text]` pair.
 */
export function readAssistantMessage(value: unknown): AssistantMessage | undefined {
  if (Array.isArray(value))
    return value.length === 2 && ASSISTANT.has(value[0]) && typeof value[1] === "string"
      ? {
          id: undefined,
          text: value[1],
          callsTools: false,
          withText: (id, content) => ({ role: "assistant", id, content }),
        }
      : undefined
  if (typeof value !== "object" || value === null) return undefined
  const record = value as Record<string, unknown>
  const native = typeof record.getType === "function"
  const serialized =
    record.lc === 1 && Array.isArray(record.id) && /^AIMessage(Chunk)?$/.test(record.id.at(-1))
  const role = native ? (record.getType as () => unknown)() : (record.role ?? record.type)
  if (!serialized && !ASSISTANT.has(role as string)) return undefined
  const fields = serialized ? ((record.kwargs ?? {}) as Record<string, unknown>) : record
  if (typeof fields.content !== "string" && !Array.isArray(fields.content)) return undefined
  return {
    id: typeof fields.id === "string" && fields.id ? fields.id : undefined,
    text: messageText(fields.content),
    callsTools: Array.isArray(fields.tool_calls) && fields.tool_calls.length > 0,
    withText: (id, content) =>
      native
        ? answerMessage(id, content, record)
        : record.role === undefined && !serialized
          ? { type: "ai", id, content }
          : { role: "assistant", id, content },
  }
}

export interface AnswerChange {
  /** The answer that was replaced, absent when the run ended without one. */
  readonly original?: AssistantMessage
  readonly message: unknown
}

/**
 * Ask about the answer an authored graph or function ended on: its last
 * message, when that is the assistant's. One that calls tools is a step, as on
 * an `agent()` route: it is kept whole, and an answer is added after it.
 * `undefined` leaves the messages as they are.
 */
export async function decideAuthoredAnswer(
  messages: readonly unknown[],
  finalize: FinalizeAnswer,
): Promise<AnswerChange | undefined> {
  const last = readAssistantMessage(messages.at(-1))
  const original = last?.callsTools ? undefined : last
  const answer = await (original
    ? finalize(original.text, original.id ? { id: original.id } : {})
    : last
      ? finalize("")
      : finalize("", { unanswered: true }))
  if (!answer || (!original && answer.text === "")) return undefined
  return original
    ? { original, message: original.withText(answer.id, answer.text) }
    : { message: answerMessage(answer.id, answer.text) }
}

/** The output of a run that nothing else saves, with its answer decided. */
export async function finalizeAuthoredOutput(
  output: unknown,
  finalize: FinalizeAnswer,
): Promise<unknown> {
  const messages = (output as { readonly messages?: unknown } | null | undefined)?.messages
  if (!Array.isArray(messages)) return output
  const change = await decideAuthoredAnswer(messages, finalize)
  if (!change) return output
  const kept = change.original ? messages.slice(0, -1) : messages
  return { ...(output as object), messages: [...kept, change.message] }
}
