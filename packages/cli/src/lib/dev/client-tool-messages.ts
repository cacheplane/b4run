import { type ClientToolDefinition, isClientToolCallEnvelope } from "@b4run/core"
import type { B4MessageContent } from "@b4run/sdk"
import { type ClientToolRuntime, MAX_CLIENT_TOOL_RESULT } from "./client-tool-runtime.js"
import { isClientToolCallExpired } from "./client-tool-turn.js"
import type { PendingInterrupt } from "./pending-interrupts.js"
import { createRequestErrorBody } from "./server-errors.js"

/** The provider tool-call ids of these client parks (envelopes that carry one). */
export function clientToolCallIds(parks: readonly PendingInterrupt[]): ReadonlySet<string> {
  return new Set(
    parks.flatMap((park) => (isClientToolCallEnvelope(park.value) ? [park.value.toolCallId] : [])),
  )
}

/**
 * Screens `role: "tool"` messages over MAX_CLIENT_TOOL_RESULT (measured by
 * `resultTextForScreen`: text and JSON, not inline media bytes) before
 * `resolveClientToolTurn`, which stores answers before it decides anything,
 * so an over-cap result is never recorded.
 *
 * 413 only when this request is ANSWERING: its last message is a tool message
 * and an over-cap one answers an outstanding, unexpired parked call. Every
 * AG-UI client resends its history, so refusing any other request that still
 * carries an over-cap result would dead-end the thread: every later run,
 * including a new user message after the TTL, would be refused forever.
 * Otherwise the over-cap messages are dropped from what the resolver sees, so
 * the call reads as unanswered and is abandoned with
 * ABANDONED_CLIENT_TOOL_RESULT; the over-cap content never reaches the store
 * or the model.
 */
export async function screenOversizedClientToolResults<
  M extends {
    readonly role: string
    readonly content: B4MessageContent
    readonly toolCallId?: string
  },
>(
  store: NonNullable<ClientToolRuntime["store"]>,
  threadId: string,
  clientParks: readonly PendingInterrupt[],
  messages: readonly M[],
  now: Date,
): Promise<{ readonly refused?: Response; readonly messages: readonly M[] }> {
  const encoder = new TextEncoder()
  const oversized = (message: M): boolean =>
    message.role === "tool" &&
    encoder.encode(resultTextForScreen(message.content)).byteLength > MAX_CLIENT_TOOL_RESULT
  if (!messages.some(oversized)) return { messages }
  if (messages.at(-1)?.role === "tool") {
    const parked = clientToolCallIds(clientParks)
    const answerable = new Set(
      (await store.listOutstanding(threadId))
        .filter((row) => parked.has(row.toolCallId) && !isClientToolCallExpired(row, now))
        .map((row) => row.toolCallId),
    )
    const refused = messages.some(
      (message) =>
        oversized(message) &&
        typeof message.toolCallId === "string" &&
        answerable.has(message.toolCallId),
    )
    if (refused) {
      return {
        refused: Response.json(
          createRequestErrorBody(
            `Client tool result exceeds ${MAX_CLIENT_TOOL_RESULT} bytes of text/JSON (inline media bytes excluded)`,
            {
              code: "client_tool_result_too_large",
              maxBytes: MAX_CLIENT_TOOL_RESULT,
            },
          ),
          { status: 413 },
        ),
        messages,
      }
    }
  }
  return { messages: messages.filter((message) => !oversized(message)) }
}

/**
 * The request's client tools plus a stub definition for each parked call
 * whose tool the request did not send. The rebuilt definition only has to
 * carry the name: the call is already made, and the stub's replay reads its
 * result from the resume value, not from its schema. It is replay-only, so a
 * NEW call to it is refused instead of parked.
 */
export function withParkedClientTools(
  requested: readonly ClientToolDefinition[],
  parks: readonly PendingInterrupt[],
): readonly ClientToolDefinition[] {
  const names = new Set(requested.map((tool) => tool.name))
  const rebuilt: ClientToolDefinition[] = []
  for (const park of parks) {
    if (!isClientToolCallEnvelope(park.value)) continue
    const name = park.value.name
    if (typeof name !== "string" || names.has(name)) continue
    names.add(name)
    // Replay-only: the model may still call the rebuilt stub anew in the
    // resumed turn, and that call must not park on a tool the client did not
    // offer on this run.
    rebuilt.push({
      name,
      description: "",
      parameters: { type: "object", properties: {} },
      replayOnly: true,
    })
  }
  return rebuilt.length === 0 ? requested : [...requested, ...rebuilt]
}

/**
 * What the 64 KiB client-tool-result screen measures (spec §6): a string as
 * is; a part list as its JSON with every `data` source's `value` blanked.
 * Text and JSON stay bounded by MAX_CLIENT_TOOL_RESULT; inline media bytes are
 * bounded by the AG-UI body ceiling only.
 */
function resultTextForScreen(content: B4MessageContent): string {
  if (typeof content === "string") return content
  return JSON.stringify(
    content.map((part) =>
      part.type === "text" || part.source.type !== "data"
        ? part
        : { ...part, source: { ...part.source, value: "" } },
    ),
  )
}
