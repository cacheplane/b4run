/*
 * The part of capture.json the figures read. capture.mts writes it to shown.json,
 * so a reader does not download the rest, and scenario.test.ts checks that the
 * file still is that part.
 */

export interface StoredMessage {
  readonly role: string
  readonly content: unknown
  readonly calls?: readonly { readonly name?: string | undefined; readonly args: unknown }[]
}

export interface Store {
  readonly thread: string
  readonly messages: readonly StoredMessage[]
  readonly pending: readonly {
    readonly status: string
    readonly tool: string
    readonly args: string
  }[]
}

interface Turn {
  readonly pid: number
  readonly request: {
    readonly method: string
    readonly path: string
    readonly body: { readonly input: { readonly messages: readonly StoredMessage[] } }
  }
  readonly status: number
  readonly run?: string
  readonly messages?: readonly StoredMessage[]
  readonly sentToModel: readonly (readonly StoredMessage[])[]
  readonly store: Store
}
interface OnDisk {
  readonly store: Store
  readonly refunds: readonly string[]
}
interface Answer {
  readonly pid: number
  readonly decision: string
  readonly run?: string
  readonly messages?: readonly StoredMessage[]
  readonly error?: string
}

/** The fields of capture.json the figures need. */
export interface Recorded {
  readonly conversation: {
    readonly first: Turn
    readonly stopped: { readonly sent: string; readonly store: Store }
    readonly restored: { readonly pid: number; readonly store: Store }
    readonly second: Turn
  }
  readonly approval: {
    readonly asked: Turn & OnDisk
    readonly killed: { readonly sent: string } & OnDisk
    readonly restored: { readonly pid: number; readonly thread?: string } & OnDisk
    readonly answered: Answer & OnDisk
    readonly again: Answer & OnDisk
  }
}

const shownTurn = ({ pid, request, run, messages, sentToModel, store }: Turn) => ({
  pid,
  endpoint: `${request.method} ${request.path}`,
  asked: request.body.input.messages[0]?.content,
  run,
  reply: messages?.at(-1)?.content,
  /** The messages in the turn's first model request, without the system prompt. */
  sentToModel: sentToModel[0]?.filter(({ role }) => role !== "developer").length,
  store,
})
const shownAnswer = ({ pid, decision, run, messages, error, store, refunds }: Answer & OnDisk) => ({
  pid,
  decision,
  ...(run !== undefined ? { run } : {}),
  ...(messages ? { reply: messages.at(-1)?.content } : {}),
  ...(error !== undefined ? { error } : {}),
  store,
  refunds,
})

export function toShown({ conversation, approval }: Recorded) {
  return {
    conversation: {
      first: shownTurn(conversation.first),
      stopped: { sent: conversation.stopped.sent, store: conversation.stopped.store },
      restored: { pid: conversation.restored.pid, store: conversation.restored.store },
      second: shownTurn(conversation.second),
    },
    approval: {
      asked: { ...shownTurn(approval.asked), refunds: approval.asked.refunds },
      killed: {
        sent: approval.killed.sent,
        store: approval.killed.store,
        refunds: approval.killed.refunds,
      },
      restored: {
        pid: approval.restored.pid,
        thread: approval.restored.thread,
        store: approval.restored.store,
        refunds: approval.restored.refunds,
      },
      answered: shownAnswer(approval.answered),
      again: shownAnswer(approval.again),
    },
  }
}
