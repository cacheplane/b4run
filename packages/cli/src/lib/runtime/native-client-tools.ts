import { fromRunAgentInput } from "@b4run/ag-ui"
import { type ClientToolResumeValue, isClientToolCallEnvelope } from "@b4run/core"
import {
  type ClientToolCallRecord,
  type ClientToolRecorder,
  createMemoryClientToolCallStore,
} from "@b4run/sdk"
import type { RuntimeThreadRecord, RuntimeTransaction } from "@b4run/sdk/agent-protocol"
import {
  screenOversizedClientToolResults,
  withParkedClientTools,
} from "../dev/client-tool-messages.js"
import { resolveClientToolTurn } from "../dev/client-tool-turn.js"
import type { PendingInterrupt } from "../dev/pending-interrupts.js"
import { ProtocolError } from "../dev/protocol/errors.js"
import type { NativeSubmission } from "./native-submission.js"

interface ClientPark extends PendingInterrupt {
  readonly taskId: string
  readonly resumeKey: string
}
interface ParkedCalls {
  readonly sourceRunId: string
  readonly checkpointId: string
  readonly scopeKey: string
  readonly records: readonly ClientToolCallRecord[]
  readonly parks: readonly ClientPark[]
}
export interface ClientContinuation extends ParkedCalls {
  readonly resume: Readonly<Record<string, ClientToolResumeValue>>
}
export class NativeToolError extends Error {
  constructor(readonly response: Response) {
    super("Native client tool answer refused")
  }
}

/** True while the selected head is this Run's own park on client tool calls.
 * That head waits for its answer and must not be retired as a stopped turn. */
export function awaitsClientTools(row: RuntimeThreadRecord, runId: string): boolean {
  const calls = row.protectedMetadata.nativeClientCalls as ParkedCalls | undefined
  return calls?.sourceRunId === runId && calls.checkpointId === row.headCheckpointId
}

/** A Run that was resuming client tool calls when it stopped has consumed their
 * answers. Its retired turn must not leave those calls waiting for another one. */
export async function dropConsumedClientTools(tx: RuntimeTransaction): Promise<void> {
  const row = await tx.thread.get()
  if (!row?.protectedMetadata.nativeClientCalls) return
  const { nativeClientCalls: _consumed, ...protectedMetadata } = row.protectedMetadata
  await tx.thread.put({
    ...row,
    revision: row.revision + 1,
    protectedMetadata,
  })
}

// Resolve only server-issued, scope-bound calls. The scratch store is a
// transactional projection of protected records, never an authority itself.
export async function acceptClientTools(
  row: RuntimeThreadRecord | undefined,
  native: NativeSubmission | undefined,
  scopeKey: string,
  mode: "create" | "permission",
): Promise<{
  submission: NativeSubmission | undefined
  acknowledgement?: { pendingIds: readonly string[]; calls?: ParkedCalls }
}> {
  const calls = row?.protectedMetadata.nativeClientCalls as ParkedCalls | undefined
  if (!calls) {
    // A client can resend its entire history on a fresh run ID. With
    // nothing pending this is a successful no-op, never a second invocation.
    if (
      mode === "create" &&
      native?.clientToolsAllowed &&
      native.input.messages.at(-1)?.role === "tool"
    )
      return { submission: native, acknowledgement: { pendingIds: [] } }
    return { submission: native }
  }
  if (!native?.clientToolsAllowed) throw new ProtocolError("thread_busy")
  if (calls.scopeKey !== scopeKey || calls.records.some((r) => r.routeId !== native.agentId))
    throw new ProtocolError("not_found")
  if (!row || calls.checkpointId !== row.headCheckpointId || calls.sourceRunId !== row.currentRunId)
    throw new ProtocolError("stale_generation")
  const threadId = row.thread.thread_id
  const store = createMemoryClientToolCallStore()
  for (const record of calls.records) await store.issue(record)
  const now = new Date()
  const screened = await screenOversizedClientToolResults(
    store,
    threadId,
    calls.parks,
    fromRunAgentInput(native.input).messages,
    now,
  )
  if (screened.refused) throw new NativeToolError(screened.refused)
  const turn = await resolveClientToolTurn({
    store,
    threadId,
    pending: { interrupts: calls.parks, malformed: false },
    messages: screened.messages,
    now,
  })
  if (turn.mode === "partial" && mode === "create") {
    const records = await store.listForThread(threadId)
    return {
      submission: native,
      acknowledgement: {
        calls: { ...calls, records },
        pendingIds: records
          .filter((r) => r.answeredAt === null && r.voidedAt === null)
          .map((r) => r.toolCallId),
      },
    }
  }
  if (turn.mode !== "resume" && turn.mode !== "abandon")
    throw new ProtocolError("incomplete_responses")
  const resume =
    turn.mode === "resume"
      ? turn.resume
      : Object.fromEntries(
          calls.parks.map((p, index) => [
            p.resumeKey,
            { clientToolResult: turn.calls[index]!.result },
          ]),
        )
  return {
    submission: {
      ...native,
      clientTools: withParkedClientTools(native.clientTools, calls.parks),
      clientContinuation: { ...calls, resume },
    },
  }
}

export function nativeClientTools(
  native: NativeSubmission,
  threadId: string,
  runId: string,
  scopeKey: string,
) {
  const replay = new Set(native.clientContinuation?.records.map((r) => r.toolCallId))
  const active = new Map<string, ClientToolCallRecord>()
  const recorder: ClientToolRecorder = {
    has: async (id) => replay.has(id),
    record: async (call) => {
      if (active.has(call.toolCallId)) throw new ProtocolError("invalid_request")
      const issued = new Date()
      active.set(call.toolCallId, {
        ...call,
        threadId,
        kind: "client",
        routeId: native.agentId,
        runId,
        issuedAt: issued.toISOString(),
        expiresAt: new Date(issued.getTime() + native.clientToolTtlMs).toISOString(),
        answeredAt: null,
        result: null,
        voidedAt: null,
        settledAt: null,
        parentToolCallId: null,
      })
    },
  }
  const parks: ClientPark[] = []
  return {
    recorder,
    park(taskId: string, resumeKey: string, value: unknown) {
      if (!isClientToolCallEnvelope(value)) return false
      const record = active.get(value.toolCallId)
      if (!record || record.interruptId !== value.interruptId || record.toolName !== value.name)
        throw new ProtocolError("approval_changed")
      parks.push({
        taskId,
        resumeKey,
        interruptId: value.interruptId,
        value,
        aliases: [],
      })
      return true
    },
    async commit(tx: RuntimeTransaction, checkpointId?: string) {
      if (!parks.length && !native.clientContinuation) return []
      const row = await tx.thread.get()
      const run = await tx.runs.get(runId)
      if (
        !row ||
        row.currentRunId !== runId ||
        run?.execution?.fence !== tx.scope.fence ||
        run.execution.ownerId !== (await tx.executionOwner())
      )
        throw new ProtocolError("stale_generation")
      const { nativeClientCalls: _closed, ...previous } = row.protectedMetadata
      const protectedMetadata: Record<string, unknown> = { ...previous }
      const records = parks.map(
        (park) => active.get((park.value as { toolCallId: string }).toolCallId)!,
      )
      if (parks.length) {
        if (!checkpointId || checkpointId !== row.headCheckpointId)
          throw new ProtocolError("stale_generation")
        protectedMetadata.nativeClientCalls = {
          scopeKey,
          sourceRunId: runId,
          checkpointId,
          parks,
          records,
        } satisfies ParkedCalls
      }
      await tx.thread.put({
        ...row,
        revision: row.revision + 1,
        protectedMetadata,
      })
      return records.map((r) => r.toolCallId)
    },
  }
}
