/** Validate the recovery coordinates before following a Thread. They must
 * identify exactly the committed snapshot that was rendered. */
export interface AttachState {
  readonly generation: string
  readonly throughSeq: number
  readonly status: string
  readonly run: Record<string, unknown> | null
  readonly live: boolean
  readonly messages: readonly unknown[]
  readonly activity: readonly unknown[]
  readonly pending: readonly unknown[]
  readonly complete: boolean
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function settledStatus(value: unknown): boolean {
  return value === "success" || value === "error" || value === "interrupted" || value === "timeout"
}

export function parseStateFrame(value: unknown, threadId: string): AttachState | undefined {
  if (
    !isRecord(value) ||
    value.thread_id !== threadId ||
    typeof value.status !== "string" ||
    !isRecord(value.metadata)
  )
    return
  const recovery = value.metadata.b4
  if (!isRecord(recovery) || recovery.v !== 1) return
  const { generation, throughSeq, run, activity, pending, history, eventId } = recovery
  if (
    typeof generation !== "string" ||
    !generation ||
    typeof throughSeq !== "number" ||
    !Number.isSafeInteger(throughSeq) ||
    throughSeq < 0 ||
    eventId !== (throughSeq ? `b4e1.${generation}.${throughSeq}` : null) ||
    !Array.isArray(activity) ||
    !Array.isArray(pending) ||
    !isRecord(history) ||
    typeof history.complete !== "boolean" ||
    !(
      run === null ||
      (isRecord(run) &&
        typeof run.runId === "string" &&
        (run.phase === "settled"
          ? settledStatus(run.status)
          : (run.phase === "accepted" || run.phase === "running") && run.status === "pending"))
    )
  )
    return
  return {
    generation,
    throughSeq,
    status: value.status,
    run,
    live: run !== null && run.phase !== "settled",
    messages: Array.isArray(value.messages) ? value.messages : [],
    activity,
    pending,
    complete: history.complete,
  }
}
