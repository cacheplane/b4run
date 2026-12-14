import { type AttachState, isRecord } from "./attach-state.js"

const MEDIA_TYPES: ReadonlySet<string> = new Set([
  "image",
  "audio",
  "video",
  "document",
  "file",
  "image_url",
])

/**
 * A media part (AG-UI `{ type, source }`) or LangChain block (`{ type, data |
 * url | fileId }`, `{ type: "image_url", image_url }`) as a short placeholder
 * such as `[image image/png]`, so a tail never prints base64. Anything else is
 * returned unchanged.
 */
function mediaPlaceholder(value: unknown): unknown {
  if (!isRecord(value) || typeof value.type !== "string" || !MEDIA_TYPES.has(value.type)) {
    return value
  }
  const source = isRecord(value.source) ? value.source : undefined
  if (
    source === undefined &&
    !(
      "base64" in value ||
      "data" in value ||
      "url" in value ||
      "fileId" in value ||
      "image_url" in value
    )
  ) {
    return value
  }
  const type = value.type === "image_url" ? "image" : value.type
  const mimeType =
    typeof source?.mimeType === "string"
      ? source.mimeType
      : typeof value.mimeType === "string"
        ? value.mimeType
        : undefined
  return mimeType !== undefined ? `[${type} ${mimeType}]` : `[${type}]`
}

function stringifyContent(content: unknown): string {
  if (typeof content === "string") return content
  try {
    return JSON.stringify(content, (_key, value) => mediaPlaceholder(value)) ?? String(content)
  } catch {
    return String(content)
  }
}

function renderMessages(value: unknown, lines: string[]): void {
  if (!isRecord(value)) return
  const messages = Object.hasOwn(value, "messages") ? value.messages : undefined
  if (!Array.isArray(messages)) return
  for (const message of messages) {
    if (!isRecord(message)) continue
    const role = typeof message.role === "string" ? message.role : "message"
    const content = Object.hasOwn(message, "content") ? message.content : undefined
    lines.push(`${role}: ${stringifyContent(content)}`)
  }
}

function renderActivity(item: unknown) {
  if (!isRecord(item) || typeof item.type !== "string" || item.type === "message") return []
  return [`[${item.type}] ${stringifyContent(item.payload)}`]
}

export function renderSnapshot(state: AttachState): string[] {
  const lines: string[] = [
    `-- status: ${state.status} live: ${state.live} through: ${state.throughSeq} --`,
  ]
  renderMessages({ messages: state.messages }, lines)
  for (const item of state.activity) lines.push(...renderActivity(item))
  if (!state.complete) lines.push("[warning] older activity is available in thread history")
  for (const pending of state.pending) {
    if (isRecord(pending) && isRecord(pending.data))
      lines.push(
        `[interrupt] ${pending.data.interruptId} ${stringifyContent(pending.data.payload)}`,
      )
  }
  if (!state.live && state.run) lines.push(outcome(state.run))
  return lines
}

function outcome(run: Record<string, unknown>): string {
  return `[outcome] ${run.status} ${run.reason ?? ""}${run.effectsUncertain ? " (effects uncertain)" : ""}`.trim()
}

export function renderFrame(method: string, data: unknown): string[] {
  if (!isRecord(data)) return []
  if (method === "messages") {
    if (data.event === "content-block-delta" && isRecord(data.delta)) {
      if (data.delta.type === "text-delta" && typeof data.delta.text === "string")
        return [data.delta.text]
      if (data.delta.type === "reasoning-delta" && typeof data.delta.reasoning === "string")
        return [`[reasoning] ${data.delta.reasoning}`]
    }
    if (data.event === "error") return [`[error] ${data.message}`]
    return []
  }
  if (method === "tools") {
    const name = data.toolName ?? data.toolCallId
    if (data.event === "tool-started")
      return [`[tool_call] ${name} ${stringifyContent(data.input)}`]
    if (data.event === "tool-finished")
      return [`[tool_result] ${name} ${stringifyContent(data.output)}`]
    if (data.event === "tool-error") return [`[tool_error] ${name} ${data.message}`]
    return []
  }
  if (method === "input.requested")
    return [`[interrupt] ${data.interruptId} ${stringifyContent(data.payload)}`]
  if (method === "custom") {
    if (data.name === "b4.activity") return renderActivity(data.payload)
    if (data.name === "b4.run" && isRecord(data.payload))
      return data.payload.phase === "settled" ? [outcome(data.payload)] : []
    return [`[${data.name ?? "custom"}] ${stringifyContent(data.payload)}`]
  }
  return [`[${method}] ${stringifyContent(data)}`]
}
