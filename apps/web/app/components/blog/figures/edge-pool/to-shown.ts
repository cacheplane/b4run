/** One request, as capture.mts records it. */
interface RecordedRequest {
  readonly status: number
  readonly ms: number
  readonly reply?: string
  readonly error?: string
  readonly modelCalls: number
  readonly handedConnectionsOf: readonly number[]
}

interface Recording {
  readonly pools: Readonly<Record<"module" | "request", readonly RecordedRequest[]>>
  readonly stream: {
    readonly worker: readonly {
      readonly ms: number
      readonly event: string
      readonly text?: string
    }[]
  }
}

/** The part of capture.json the figures show, which is all a reader downloads. */
export function toShown({ pools, stream }: Recording) {
  const shownRequests = (requests: readonly RecordedRequest[]) =>
    requests.map(({ status, ms, reply, error, modelCalls, handedConnectionsOf }) => ({
      status,
      ms,
      ...(reply === undefined ? {} : { reply }),
      ...(error === undefined ? {} : { error }),
      modelCalls,
      handedConnectionsOf,
    }))
  return {
    pools: { module: shownRequests(pools.module), request: shownRequests(pools.request) },
    stream: stream.worker.map(({ ms, event, text }) => ({ ms, event, ...(text ? { text } : {}) })),
  }
}
