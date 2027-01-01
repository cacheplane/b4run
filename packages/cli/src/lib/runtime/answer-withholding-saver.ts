import {
  type AssistantMessage,
  decideAuthoredAnswer,
  type FinalizeAnswer,
  readAssistantMessage,
} from "@b4run/langchain/internal/runtime"
import type { RunnableConfig } from "@langchain/core/runnables"
import {
  BaseCheckpointSaver,
  type ChannelVersions,
  type Checkpoint,
  type CheckpointListOptions,
  type CheckpointMetadata,
  type CheckpointPendingWrite,
  type CheckpointTuple,
  copyCheckpoint,
  type PendingWrite,
  uuid6,
  WRITES_IDX_MAP,
} from "@langchain/langgraph-checkpoint"
import { ProtocolError } from "../dev/protocol/errors.js"

interface HeldPut {
  readonly kind: "put"
  readonly config: RunnableConfig
  checkpoint: Checkpoint
  readonly metadata: CheckpointMetadata
  readonly versions: ChannelVersions
}
interface HeldWrites {
  readonly kind: "writes"
  readonly config: RunnableConfig
  writes: PendingWrite[]
  readonly taskId: string
  readonly taskPath: string
}
type Field = readonly [name: string, value: unknown]
type Edit = (message: AssistantMessage) => unknown

/**
 * Keeps the answer of an authored graph out of storage until the run's `after`
 * hook has decided it.
 *
 * LangGraph saves a node's output, and then the state it led to, before anyone
 * knows which message is the last. So from the first save that carries a new
 * assistant message on, this saver keeps every save in memory, in order. One
 * that calls tools is a step, not an answer, and holds nothing back.
 * {@link settle} writes them once the answer is decided, with the decision in
 * place of the answer everywhere it appears. Until then a reader sees the
 * thread as it was before that message. Editing the saves, not the graph's
 * state, means the author's reducer never sees a second message to merge.
 *
 * One invocation owns an instance. Saves before the first assistant message go
 * straight through, as they do without a hook.
 */
export class AnswerWithholdingSaver extends BaseCheckpointSaver {
  private readonly held: (HeldPut | HeldWrites)[] = []
  /** The assistant messages the thread had before this run. */
  private earlier: readonly AssistantMessage[] | undefined
  private closed = false
  /** Parallel tasks save concurrently; the saves are kept in the order they came. */
  private tail: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly inner: BaseCheckpointSaver,
    private readonly threadId: string,
  ) {
    super()
  }

  async getTuple(config: RunnableConfig): Promise<CheckpointTuple | undefined> {
    if (config.configurable?.checkpoint_ns) return this.inner.getTuple(config)
    return this.enqueue(() => this.read(config))
  }

  async *list(
    config: RunnableConfig,
    options: CheckpointListOptions = {},
  ): AsyncGenerator<CheckpointTuple> {
    const { limit, before, filter } = options
    const wanted = config.configurable?.checkpoint_id
    const beforeId = before?.configurable?.checkpoint_id
    let left = limit ?? Number.POSITIVE_INFINITY
    const puts = config.configurable?.checkpoint_ns ? [] : this.puts().reverse()
    for (const put of puts) {
      if (left <= 0) return
      const metadata = put.metadata as unknown as Record<string, unknown>
      if (
        (wanted && put.checkpoint.id !== wanted) ||
        (beforeId && put.checkpoint.id >= beforeId) ||
        Object.entries(filter ?? {}).some(([key, value]) => metadata[key] !== value)
      )
        continue
      left--
      yield this.tuple(put)
    }
    if (left > 0)
      yield* this.inner.list(config, {
        ...options,
        ...(limit === undefined ? {} : { limit: left }),
      })
  }

  async put(
    config: RunnableConfig,
    checkpoint: Checkpoint,
    metadata: CheckpointMetadata,
    versions: ChannelVersions,
  ): Promise<RunnableConfig> {
    if (config.configurable?.checkpoint_ns)
      return this.inner.put(config, checkpoint, metadata, versions)
    // Read now: a node may change the same objects while this waits its turn.
    const snapshot = this.snapshot(checkpoint)
    return this.enqueue(async () => {
      const saved = await snapshot
      if (!(await this.holds(Object.entries(saved.channel_values))))
        return this.inner.put(config, saved, metadata, versions)
      this.held.push({ kind: "put", config, checkpoint: saved, metadata, versions })
      return this.at(saved.id)
    })
  }

  async putWrites(
    config: RunnableConfig,
    writes: PendingWrite[],
    taskId: string,
    taskPath = "",
  ): Promise<void> {
    if (config.configurable?.checkpoint_ns) return this.saveWrites(config, writes, taskId, taskPath)
    const snapshot = this.snapshot(writes)
    return this.enqueue(async () => {
      const saved = await snapshot
      // A node's message has no id yet, so an answer that repeats an earlier
      // one can't be told from it by its text. Hold either.
      if (!(await this.holds(saved, true))) return this.saveWrites(config, saved, taskId, taskPath)
      this.held.push({ kind: "writes", config, writes: saved, taskId, taskPath })
    })
  }

  async deleteThread(threadId: string): Promise<void> {
    await this.inner.deleteThread(threadId)
  }

  /** The graph finished: decide its answer, then save what was held. */
  async settle(finalize: FinalizeAnswer): Promise<void> {
    await this.close()
    const head = await this.read(this.root())
    const messages = head?.checkpoint.channel_values.messages
    // A graph with no `messages` state has no answer B4.run can name.
    if (head && Array.isArray(messages)) {
      const change = await decideAuthoredAnswer(messages, finalize)
      const last = this.puts().at(-1)
      if (change?.original && last) {
        const { original, message } = change
        this.edit((found) => (!found.callsTools && same(found, original) ? message : undefined))
      } else if (change) {
        const kept = change.original ? messages.slice(0, -1) : messages
        this.replaceMessages(head, last, [...kept, change.message])
      }
    }
    await this.flush()
  }

  /**
   * The graph stopped or failed, so nobody decided on what it wrote. Its
   * progress is saved, with each new assistant message emptied. One that calls
   * tools keeps its text, as on an `agent()` route.
   */
  async abandon(): Promise<void> {
    await this.close()
    this.edit((found) =>
      found.callsTools || found.text === "" || this.isEarlier(found)
        ? undefined
        : found.withText(found.id ?? crypto.randomUUID(), ""),
    )
    await this.flush()
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    // A hard-aborted graph can still have a node running after the run settled.
    if (this.closed) return Promise.reject(new ProtocolError("stale_generation"))
    const result = this.tail.then(operation)
    this.tail = result.catch(() => {})
    return result
  }

  private async close(): Promise<void> {
    this.closed = true
    await this.tail
  }

  private root(): RunnableConfig {
    return { configurable: { thread_id: this.threadId, checkpoint_ns: "" } }
  }

  private at(id: string): RunnableConfig {
    return { configurable: { ...this.root().configurable, checkpoint_id: id } }
  }

  private puts(): HeldPut[] {
    return this.held.filter((entry) => entry.kind === "put")
  }

  /** What storage would hand back, so holding a save changes nothing about it. */
  private snapshot<T>(value: T): Promise<T> {
    const copy = this.serde
      .dumpsTyped(value)
      .then(([type, bytes]) => this.serde.loadsTyped(type, bytes) as Promise<T>)
    // The queued save reports the failure, which can be after this one settles.
    copy.catch(() => {})
    return copy
  }

  /** The declared signature has no task path; LangGraph passes one and the runtime's saver keeps it. */
  private saveWrites(
    config: RunnableConfig,
    writes: PendingWrite[],
    taskId: string,
    taskPath: string,
  ): Promise<void> {
    const inner: {
      putWrites(
        config: RunnableConfig,
        writes: PendingWrite[],
        taskId: string,
        taskPath: string,
      ): Promise<void>
    } = this.inner
    return inner.putWrites(config, writes, taskId, taskPath)
  }

  private async holds(fields: readonly Field[], needsId = false): Promise<boolean> {
    if (this.held.length) return true
    if (!this.earlier) {
      const before: AssistantMessage[] = []
      const tuple = await this.inner.getTuple(this.root())
      rewrite(Object.entries(tuple?.checkpoint.channel_values ?? {}), (found) => {
        before.push(found)
        return undefined
      })
      this.earlier = before
    }
    let isNew = false
    rewrite(fields, (found) => {
      isNew ||=
        found.text !== "" &&
        !found.callsTools &&
        ((needsId && found.id === undefined) || !this.isEarlier(found))
      return undefined
    })
    return isNew
  }

  private isEarlier(message: AssistantMessage): boolean {
    return !!this.earlier?.some(
      (earlier) => same(earlier, message) && earlier.text === message.text,
    )
  }

  private async read(config: RunnableConfig): Promise<CheckpointTuple | undefined> {
    const id: unknown = config.configurable?.checkpoint_id
    const puts = this.puts()
    const put = id ? puts.find(({ checkpoint }) => checkpoint.id === id) : puts.at(-1)
    if (put) return this.tuple(put)
    const saved = await this.inner.getTuple(config)
    const writes = saved ? this.pendingWrites(saved.checkpoint.id) : []
    return saved && writes.length
      ? { ...saved, pendingWrites: [...(saved.pendingWrites ?? []), ...writes] }
      : saved
  }

  private tuple({ config, checkpoint, metadata }: HeldPut): CheckpointTuple {
    const parent: unknown = config.configurable?.checkpoint_id
    return {
      config: this.at(checkpoint.id),
      checkpoint: copyCheckpoint(checkpoint),
      metadata,
      ...(typeof parent === "string" ? { parentConfig: this.at(parent) } : {}),
      pendingWrites: this.pendingWrites(checkpoint.id),
    }
  }

  private pendingWrites(checkpointId: string): CheckpointPendingWrite[] {
    const byKey = new Map<string, CheckpointPendingWrite>()
    for (const entry of this.held) {
      if (entry.kind !== "writes" || entry.config.configurable?.checkpoint_id !== checkpointId)
        continue
      entry.writes.forEach(([channel, value], position) => {
        const index = WRITES_IDX_MAP[channel] ?? position
        const key = `${index}:${entry.taskId}`
        // As the runtime's own saver does: a task's repeated output is kept once.
        if (index < 0 || !byKey.has(key)) byKey.set(key, [entry.taskId, channel, value])
      })
    }
    return [...byKey.values()]
  }

  private edit(edit: Edit): void {
    for (const entry of this.held) {
      if (entry.kind === "put")
        entry.checkpoint = {
          ...entry.checkpoint,
          channel_values: Object.fromEntries(
            rewrite(Object.entries(entry.checkpoint.channel_values), edit),
          ),
        }
      else entry.writes = rewrite(entry.writes, edit)
    }
  }

  /**
   * Give the finished state other messages. When it is already saved, which
   * means no new assistant text was in it, a checkpoint after it carries them.
   */
  private replaceMessages(
    head: CheckpointTuple,
    last: HeldPut | undefined,
    messages: readonly unknown[],
  ): void {
    const channel_values = { ...head.checkpoint.channel_values, messages: [...messages] }
    if (last) {
      last.checkpoint = { ...last.checkpoint, channel_values }
      return
    }
    const step = (head.metadata?.step ?? 0) + 1
    this.held.push({
      kind: "put",
      config: head.config,
      checkpoint: {
        ...copyCheckpoint(head.checkpoint),
        id: uuid6(step),
        ts: new Date().toISOString(),
        channel_values,
      },
      metadata: { source: "update", step, parents: {} },
      versions: {},
    })
  }

  private async flush(): Promise<void> {
    for (const entry of this.held.splice(0)) {
      if (entry.kind === "put")
        await this.inner.put(entry.config, entry.checkpoint, entry.metadata, entry.versions)
      else await this.saveWrites(entry.config, entry.writes, entry.taskId, entry.taskPath)
    }
  }
}

/**
 * LangGraph saves a node's message before its reducer gives it an id, so the
 * two copies match on their text. That also changes an older message without
 * an id and with the same text, in this run's saves only.
 */
function same(left: AssistantMessage, right: AssistantMessage): boolean {
  return left.id !== undefined && right.id !== undefined
    ? left.id === right.id
    : left.text === right.text
}

/**
 * Replace assistant messages in the values of state fields, copying only what
 * changed. Each field is read by itself: a `[name, value]` pair, or a state with
 * fields called `role` and `content`, can look like a message and isn't one.
 */
function rewrite(fields: readonly Field[], edit: Edit): [string, unknown][] {
  return fields.map(([name, value]) => [name, visit(value, edit, name)])
}

/** `pairs`: the value is an item of a `messages` list, the one place `[role, text]` is a message. */
function visit(value: unknown, edit: Edit, field?: string, pairs = false): unknown {
  if (typeof value !== "object" || value === null || ArrayBuffer.isView(value)) return value
  const message = Array.isArray(value) && !pairs ? undefined : readAssistantMessage(value)
  if (message) return edit(message) ?? value
  if (Array.isArray(value)) {
    const items = value.map((item) => visit(item, edit, undefined, field === "messages"))
    return items.some((item, index) => item !== value[index]) ? items : value
  }
  if (value instanceof Map)
    return new Map([...value].map(([key, item]) => [key, visit(item, edit)]))
  if (value instanceof Set) return new Set([...value].map((item) => visit(item, edit)))
  // Another message, or an object that owns its own state.
  if (typeof (value as { getType?: unknown }).getType === "function") return value
  const changed = Object.entries(value).flatMap(([key, item]) => {
    const next = visit(item, edit, key)
    return next === item ? [] : [[key, next] as const]
  })
  if (!changed.length) return value
  // A `Send` keeps its class, which is how LangGraph recognizes it.
  return Object.assign(
    Object.create(Object.getPrototypeOf(value)),
    value,
    Object.fromEntries(changed),
  )
}
