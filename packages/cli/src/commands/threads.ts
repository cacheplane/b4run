/**
 * `b4 threads tail <thread-id>` — the first first-party Agent Protocol SSE
 * client. It parses the wire JSON defensively via `../lib/threads/*` and never
 * imports the server's internal frame types, so this command is a genuine
 * third-party consumer of the documented attach contract
 * (`/docs/dev-server/agent-protocol`) rather than a compile-time-coupled sibling.
 */
import type { B4EventStreamRequest } from "@b4run/sdk/agent-protocol"
import type { Command } from "commander"
import { CliError, type CommandIo } from "../lib/output.js"
import { parseStateFrame } from "../lib/threads/attach-state.js"
import { renderSnapshot } from "../lib/threads/tail-render.js"
import { consumeAttachStream } from "../lib/threads/tail-stream.js"

const DEFAULT_BASE = "http://127.0.0.1:3000"

const USAGE = [
  "b4 threads <subcommand> [args]",
  "  subcommands: tail <thread-id> [--url <base>] [--header <name: value>] [--json]",
].join("\n")

interface ThreadsOptions {
  readonly url?: string
  readonly header?: string[]
  readonly json?: boolean
}

export interface TailRequest {
  readonly url: URL
  readonly headers: Record<string, string>
  readonly json: boolean
}

function parseHeader(raw: string): readonly [string, string] {
  const colonIndex = raw.indexOf(":")
  if (colonIndex === -1) {
    throw new CliError('Invalid --header: expected "name: value".', 2)
  }
  const name = raw.slice(0, colonIndex).trim()
  const value = raw.slice(colonIndex + 1).trim()
  if (name === "") {
    throw new CliError("Invalid --header: header name is empty.", 2)
  }
  try {
    new Headers([[name, value]])
  } catch {
    throw new CliError("Invalid --header: header name or value contains invalid characters.", 2)
  }
  return [name, value]
}

/** Pure option validation — no I/O, so the failure modes are unit-testable. */
export function resolveTailRequest(threadId: string, options: ThreadsOptions): TailRequest {
  const base = options.url ?? DEFAULT_BASE
  let url: URL
  try {
    url = new URL(`/threads/${encodeURIComponent(threadId)}`, base)
  } catch {
    throw new CliError("Invalid --url: expected an HTTP or HTTPS server URL.", 2)
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new CliError(
      "Invalid --url: use HTTP or HTTPS without embedded credentials; use --header for authentication.",
      2,
    )
  }

  const headers: Record<string, string> = {}
  for (const raw of options.header ?? []) {
    const [name, value] = parseHeader(raw)
    headers[name] = value
  }

  return { url, headers, json: options.json ?? false }
}

function transportFailure(error: unknown): string {
  // Fetch errors may echo authorization values. Only expose known diagnostic
  // codes, never raw exception messages or causes carrying caller input.
  const code = own(own(error, "cause"), "code") ?? own(error, "code")
  switch (code) {
    case "ECONNREFUSED":
      return "connection refused"
    case "ENOTFOUND":
      return "server hostname not found"
    case "ECONNRESET":
      return "connection reset"
    case "ETIMEDOUT":
      return "connection timed out"
    default:
      return "request failed; check the URL, headers, and server"
  }
}

function own(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && Object.hasOwn(value, key)
    ? (value as Record<string, unknown>)[key]
    : undefined
}

async function runTail(threadId: string, options: ThreadsOptions, io: CommandIo): Promise<void> {
  const request = resolveTailRequest(threadId, options)
  async function send(stream?: B4EventStreamRequest) {
    let response: Response
    try {
      const headers = new Headers(request.headers)
      headers.set("accept", stream ? "text/event-stream" : "application/json")
      if (stream) headers.set("content-type", "application/json")
      response = await fetch(stream ? `${request.url}/stream` : request.url, {
        headers,
        redirect: "error",
        ...(stream ? { method: "POST", body: JSON.stringify(stream) } : {}),
      })
    } catch (error) {
      throw new CliError(
        `Cannot reach the B4.run server at ${request.url.origin}: ${transportFailure(error)}`,
        2,
      )
    }
    if (!response.ok) {
      const body = await response.json().catch(() => undefined)
      if (response.status === 404) throw new CliError(`Thread "${threadId}" not found.`, 2)
      if (own(body, "code") === "resync_required")
        throw new CliError("Thread changed. Reconnect for a fresh snapshot.", 1)
      throw new CliError(`Failed to attach to thread "${threadId}" (${response.status}).`, 2)
    }
    return response
  }
  const snapshot = await (await send()).json().catch(() => undefined)
  const state = parseStateFrame(snapshot, threadId)
  if (!state) throw new CliError("Invalid thread recovery snapshot.", 2)
  if (request.json) io.stdout(`${JSON.stringify(snapshot)}\n`)
  else for (const line of renderSnapshot(state)) io.stdout(`${line}\n`)
  if (!state.live) return
  const response = await send({
    channels: [
      "messages",
      "tools",
      "input",
      "lifecycle",
      "custom",
      "tasks",
      "updates",
      "checkpoints",
    ],
    since: state.throughSeq,
    b4: { v: 1, generation: state.generation },
  })
  if (!response.body || !response.headers.get("content-type")?.startsWith("text/event-stream")) {
    await response.body?.cancel()
    throw new CliError("Invalid thread event stream.", 2)
  }
  const result = await consumeAttachStream({
    body: response.body,
    write: io.stdout,
    json: request.json,
    generation: state.generation,
    throughSeq: state.throughSeq,
    runId: String(state.run?.runId),
  })
  if (result.outcome !== "done")
    throw new CliError(
      `Detached (${result.reason ?? "unknown outcome"}). Reconnect for a fresh snapshot.`,
      1,
    )
}

export function registerThreadsCommand(program: Command, io: CommandIo): void {
  program
    .command("threads [subcommand] [args...]")
    .description("Inspect and reattach to B4.run Agent Protocol threads")
    .option("--url <url>", "Base URL of the running B4.run server", DEFAULT_BASE)
    .option(
      "--header <header>",
      'Extra request header, as "name: value" (repeatable)',
      (value: string, previous: string[]) => [...previous, value],
      [] as string[],
    )
    .option("--json", "Print the Thread and SSE frames as JSON")
    .addHelpText("after", `\n${USAGE}`)
    .action(async (subcommand: string | undefined, args: string[], options: ThreadsOptions) => {
      await runThreadsCommand(subcommand, args, options, io)
    })
}

export async function runThreadsCommand(
  subcommand: string | undefined,
  args: readonly string[],
  options: ThreadsOptions,
  io: CommandIo,
): Promise<void> {
  if (!subcommand) {
    throw new CliError(`Missing subcommand.\n${USAGE}`, 1)
  }

  switch (subcommand) {
    case "tail": {
      const threadId = args[0]
      if (!threadId) throw new CliError(`Usage: b4 threads tail <thread-id>`, 1)
      await runTail(threadId, options, io)
      break
    }
    default:
      throw new CliError(`Unknown subcommand "${subcommand}".\n${USAGE}`, 1)
  }
}
