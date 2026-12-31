/*
 * The part of capture.json the figures read. capture.mts writes it to shown.json,
 * so a reader does not download whole message histories, and scenario.test.ts
 * checks that the file still is that part.
 */

export interface RecordedEvent {
  readonly type: string
  readonly toolCallName?: string
  readonly delta?: string
  readonly content?: string
  readonly message?: string
  readonly code?: string
}

export interface RecordedRun {
  readonly question: string
  readonly status: number
  readonly body?: { readonly error: { readonly code: string; readonly message: string } }
  readonly events?: readonly { readonly event: RecordedEvent; readonly phase: string }[]
  readonly afterCalls: readonly { readonly finalMessage: string; readonly returned?: unknown }[]
  readonly modelRequests: readonly {
    readonly response_format?: { readonly type: string }
    readonly reply: {
      readonly content?: string
      readonly toolCalls?: readonly { readonly name: string }[]
    }
  }[]
  readonly savedLast: unknown
}

export interface Capture {
  readonly schema: { readonly agent: RecordedRun; readonly workflow: RecordedRun }
  readonly after: Readonly<Record<"kept" | "replaced" | "rejected", RecordedRun>>
  readonly returnDirect: Readonly<Record<"succeeds" | "throws", RecordedRun>>
}

/** A tool's result reaches the client as a serialized message; this is its text. */
function resultText(content: string): string {
  const { kwargs } = JSON.parse(content) as { kwargs: { content: string } }
  return kwargs.content
}

function shownRun({ body, events, modelRequests, ...run }: RecordedRun): RecordedRun {
  return {
    question: run.question,
    status: run.status,
    ...(body ? { body: { error: { code: body.error.code, message: body.error.message } } } : {}),
    ...(events
      ? {
          events: events.map(({ event, phase }) => ({
            phase,
            event: {
              type: event.type,
              ...(event.toolCallName !== undefined ? { toolCallName: event.toolCallName } : {}),
              ...(event.delta !== undefined ? { delta: event.delta } : {}),
              ...(event.content !== undefined ? { content: resultText(event.content) } : {}),
              ...(event.message !== undefined ? { message: event.message } : {}),
              ...(event.code !== undefined ? { code: event.code } : {}),
            },
          })),
        }
      : {}),
    afterCalls: run.afterCalls,
    modelRequests: modelRequests.map(({ response_format, reply }) => ({
      ...(response_format ? { response_format: { type: response_format.type } } : {}),
      reply: {
        ...(reply.content !== undefined ? { content: reply.content } : {}),
        ...(reply.toolCalls ? { toolCalls: reply.toolCalls.map(({ name }) => ({ name })) } : {}),
      },
    })),
    savedLast: run.savedLast,
  }
}

export function toShown({ schema, after, returnDirect }: Capture): Capture {
  return {
    schema: { agent: shownRun(schema.agent), workflow: shownRun(schema.workflow) },
    after: {
      kept: shownRun(after.kept),
      replaced: shownRun(after.replaced),
      rejected: shownRun(after.rejected),
    },
    returnDirect: {
      succeeds: shownRun(returnDirect.succeeds),
      throws: shownRun(returnDirect.throws),
    },
  }
}
