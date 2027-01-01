import type { PromptFragment } from "@b4run/core"
import { type BackendActiveInput, normalizeProviderMessage } from "@b4run/sdk"
import {
  AIMessage,
  type BaseMessage,
  HumanMessage,
  isAIMessage,
  isHumanMessage,
  isToolMessage,
  SystemMessage,
  ToolMessage,
} from "@langchain/core/messages"
import { Runnable, RunnableBinding } from "@langchain/core/runnables"
import { isGraphBubbleUp } from "@langchain/langgraph"
import { type AgentMiddleware, createMiddleware, ToolInvocationError } from "langchain"
import { z } from "zod"
import { ModelStreamStop } from "./cooperative-stop.js"
import { type ModelRequestCounter, recordModelCallFailure } from "./model-call-failure.js"
import {
  type ModelRetryPolicy,
  providerMaxRetries,
  resolveModelRetryPolicy,
  retryCapacityErrors,
} from "./model-call-retry.js"
import { persistProviderMessage } from "./provider-message.js"
import {
  buildSummarizationHook,
  type ResolvedSummarizationConfig,
  type RunningSummary,
} from "./summarization/index.js"
import { composeSystemPrompt } from "./system-prompt.js"

/**
 * Private state field carrying the messages the model sees this turn when
 * summarization condenses the history (`null` means the full history). It is
 * `createReactAgent`'s `llmInputMessages` channel under `createAgent`, with one
 * difference: the loop-entry hook writes it on EVERY model turn, so a view
 * condensed on an earlier turn can never be read on a later one. The leading
 * underscore keeps it out of the graph's input and output.
 */
const LLM_INPUT_MESSAGES = "_b4LlmInputMessages"

/**
 * Decides what the run's answer becomes before anything saves it. Called once
 * when the model answers without calling a tool, and with `""` when a
 * `returnDirect` tool ended the run. `undefined` keeps the answer as written;
 * otherwise `text` is saved in its place as message `id`, and `""` saves no text.
 */
export type FinalizeAnswer = (
  text: string,
) => Promise<{ readonly id: string; readonly text: string } | undefined>

/** Marks an answer that was replaced by nothing, so the model is not sent an empty turn. */
const SUPPRESSED_ANSWER = "b4_suppressed"

export interface B4AgentMiddlewareOptions {
  /** Resolved provider, used to enrich standardized server-tool blocks. */
  readonly provider?: string
  /** The route's model, recorded beside an error its calls raise. */
  readonly model?: { readonly id: string; readonly requests?: ModelRequestCounter }
  readonly systemPrompt: string
  readonly promptFragments: readonly PromptFragment[]
  /** The route's own state fields, which prompt fragments may read. */
  readonly stateFieldNames: readonly string[]
  readonly summarization?: ResolvedSummarizationConfig
  /** Tools that end the run on a successful result. */
  readonly returnDirectToolNames: ReadonlySet<string>
  /** The route's `retry`, resolved; defaults to 3 attempts and a 1s base delay. */
  readonly retry?: ModelRetryPolicy
  readonly activeInput?: BackendActiveInput
  readonly finalizeAnswer?: FinalizeAnswer
}

/**
 * The middleware B4 installs on every `createAgent` route.
 *
 * Two middlewares, split by what they may write. `createAgent` hands a
 * middleware's hooks only the state fields that middleware declares, and a
 * middleware NODE (a `beforeModel` hook) writes every declared field back
 * when it returns an update, which re-applies a non-idempotent reducer such
 * as `append`. So the model/tool middleware, which has no node and never
 * writes state, declares the route's fields to read them; the loop-entry
 * middleware declares only replace-semantics fields.
 *
 * The loop-entry middleware exists only when the route summarizes or has a
 * `returnDirect` tool: each `beforeModel` hook is its own graph node and costs
 * a superstep per loop against `recursionLimit`, so a route without either
 * keeps the two-node loop it had under `createReactAgent`.
 */
export function createB4AgentMiddleware(options: B4AgentMiddlewareOptions): AgentMiddleware[] {
  // Keep B4ModelAndTools first and the only `wrapModelCall` here (the
  // loop-entry middleware has just a `beforeModel`). `createAgent` composes
  // `wrapModelCall` hooks with the first listed outermost, and wraps an error
  // thrown out of each one in a `MiddlewareError`. As the outermost, B4's
  // capacity retry sees the provider's 429 as LangChain stamped it; a
  // `wrapModelCall` middleware added after it would hand it that 429 inside
  // a `MiddlewareError`, which `isCapacityRateLimitError` looks through.
  const middleware: AgentMiddleware[] = [modelAndToolMiddleware(options)]
  if (options.activeInput && options.returnDirectToolNames.size) {
    middleware.push(
      createMiddleware({
        name: "B4ActiveInputEligibility",
        stateSchema: z.object({ _b4InputEligible: z.boolean().optional() }),
        beforeModel: {
          canJumpTo: ["end"],
          hook: async (state) =>
            endsOnReturnDirect(
              (state as { messages: BaseMessage[] }).messages,
              options.returnDirectToolNames,
            )
              ? endWithoutAnswer(options.finalizeAnswer)
              : undefined,
        },
      }) as AgentMiddleware,
    )
  }
  if (options.activeInput) middleware.push(activeInputMiddleware(options.activeInput))
  const loopEntry = loopEntryMiddleware(options)
  if (loopEntry) middleware.push(loopEntry)
  return middleware
}

/** A separate node writes only new messages, through the existing ID reducer.
 * The sync saver commits this update and its input disposition before model. */
function activeInputMiddleware(input: BackendActiveInput): AgentMiddleware {
  return createMiddleware({
    name: "B4ActiveInput",
    stateSchema: z.object({ _b4AppliedInputIds: z.array(z.string()).optional() }),
    beforeModel: async () => {
      const selected = await input.beforeModel()
      return selected
        ? {
            messages: selected.messages.map((message) => {
              if (
                typeof message.content !== "string" ||
                !["user", "system"].includes(message.role) ||
                (message.name !== undefined && typeof message.name !== "string")
              )
                throw new Error("Active input requires user/system text messages")
              const Message = message.role === "system" ? SystemMessage : HumanMessage
              return new Message({
                ...(message.id ? { id: message.id } : {}),
                content: message.content,
                ...(message.name !== undefined ? { name: message.name } : {}),
              })
            }),
            _b4AppliedInputIds: [...selected.inputIds],
          }
        : { _b4AppliedInputIds: [] }
    },
  }) as AgentMiddleware
}

function modelAndToolMiddleware(options: B4AgentMiddlewareOptions): AgentMiddleware {
  const readable: Record<string, z.ZodTypeAny> = {
    [LLM_INPUT_MESSAGES]: z.any().optional(),
    _b4AppliedInputIds: z.array(z.string()).optional(),
  }
  for (const name of options.stateFieldNames) readable[name] = z.any().optional()
  const composesPrompt = options.promptFragments.length > 0
  const retry = options.retry ?? resolveModelRetryPolicy(undefined)

  return createMiddleware({
    name: "B4ModelAndTools",
    stateSchema: z.object(readable),
    wrapModelCall: async (request, handler) => {
      const state = request.state as Record<string, unknown>
      const view = state[LLM_INPUT_MESSAGES]
      const messages = answerDanglingToolCalls(
        Array.isArray(view) ? (view as BaseMessage[]) : request.messages,
      )
      const systemMessage = composesPrompt
        ? new SystemMessage(
            await composeSystemPrompt(options.systemPrompt, options.promptFragments, {
              ...state,
              messages,
            }),
          )
        : request.systemMessage
      let next =
        !composesPrompt && messages === request.messages
          ? request
          : { ...request, messages, systemMessage }
      const history = restoreStoppedResponses(
        withoutSuppressedAnswers(messages),
        options.activeInput?.stoppedResponses,
      )
      if (history !== messages) next = { ...next, messages: history }
      const stop = request.runtime.configurable?.__b4ModelStop
      if (stop instanceof AbortSignal && Runnable.isRunnable(request.model)) {
        // ChatOpenAI.withConfig stores defaults that invoke() can overwrite.
        // Bind both signals to the model, leaving tools and checkpoint writes alone.
        const model = RunnableBinding.isRunnableBinding(request.model)
          ? request.model.withConfig({ signal: stop })
          : new RunnableBinding({ bound: request.model, config: { signal: stop } })
        next = { ...next, model }
      }
      const count = options.model?.requests?.begin()
      const send = () =>
        retryCapacityErrors(
          () => handler(next),
          retry,
          request.runtime.signal ? { signal: request.runtime.signal } : {},
        )
      try {
        // Only retry this model call on a capacity 429 before the first token.
        const answer = persistProviderMessage(
          await (count ? count.run(send) : send()),
          options.provider,
        )
        // Here, because what this returns is the first thing a checkpoint,
        // its pending writes or a state event can hold.
        return options.finalizeAnswer && !answer.tool_calls?.length
          ? await finalizeMessage(answer, options.finalizeAnswer)
          : answer
      } catch (error) {
        if (
          stop instanceof AbortSignal &&
          stop.aborted &&
          !request.runtime.signal?.aborted &&
          error instanceof Error &&
          (error === stop.reason ||
            error.name === "AbortError" ||
            error.name === "ModelAbortError" ||
            error.message === "AbortError")
        )
          throw new ModelStreamStop()
        if (options.model) {
          const attempts = count?.attempts(error)
          recordModelCallFailure(error, {
            model: options.model.id,
            ...(attempts !== undefined ? { attempts } : {}),
          })
        }
        throw error
      }
    },
    wrapToolCall: async (request, handler) => {
      try {
        return await handler(request)
      } catch (error) {
        // A human-in-the-loop interrupt is a pause, not a failure, and an
        // aborted run must stop rather than hand the model an error to read.
        if (isGraphBubbleUp(error) || request.runtime.signal?.aborted) throw error
        return toolErrorMessage(error, request.toolCall.name, request.toolCall.id)
      }
    },
  }) as AgentMiddleware
}

/**
 * The answer after the finalizer. A changed one is a new message with only the
 * new text: the original's blocks, citations, reasoning and provider metadata
 * can all repeat what was removed. It gets its own id because a provider's id
 * names the item the provider generated, which this no longer is.
 */
async function finalizeMessage(message: AIMessage, finalize: FinalizeAnswer): Promise<AIMessage> {
  const answer = await finalize(messageText(message.content))
  if (!answer) return message
  const { id, text } = answer
  return new AIMessage({
    id,
    content: text,
    ...(message.usage_metadata ? { usage_metadata: message.usage_metadata } : {}),
    ...(text === "" ? { additional_kwargs: { [SUPPRESSED_ANSWER]: true } } : {}),
  })
}

/** The end of a run a `returnDirect` tool finished: no answer, unless the finalizer adds one. */
async function endWithoutAnswer(finalize: FinalizeAnswer | undefined) {
  const answer = await finalize?.("")
  return {
    jumpTo: "end" as const,
    ...(answer?.text ? { messages: [new AIMessage({ id: answer.id, content: answer.text })] } : {}),
  }
}

/** The same prose the stream carries: text blocks only, whatever the provider's content shape. */
function messageText(content: AIMessage["content"]): string {
  if (typeof content === "string") return content
  return content
    .map((block) => (block.type === "text" && typeof block.text === "string" ? block.text : ""))
    .join("")
}

/** Some providers refuse a history with an empty assistant message in it. */
function withoutSuppressedAnswers(messages: BaseMessage[]): BaseMessage[] {
  const suppressed = (message: BaseMessage) =>
    isAIMessage(message) && message.additional_kwargs[SUPPRESSED_ANSWER] === true
  return messages.some(suppressed) ? messages.filter((message) => !suppressed(message)) : messages
}

/** Apply after prompt composition and tool repair. Summarized-away anchors
 * stay absent and the next human turn must still follow the stopped one. */
export function restoreStoppedResponses(
  messages: BaseMessage[],
  stopped?: ReadonlyMap<string, string>,
): BaseMessage[] {
  if (!stopped?.size) return messages
  const history: BaseMessage[] = []
  for (const message of messages) {
    const previous = history.at(-1)
    const text = previous?.id ? stopped.get(previous.id) : undefined
    if (text !== undefined && isHumanMessage(message)) {
      const note = "[The user stopped this response. Do not resume it unless asked.]"
      history.push(new AIMessage(text ? `${text}\n${note}` : note))
    }
    history.push(message)
  }
  return history
}

/**
 * The history with an error result after every tool call that never got one,
 * or the same array when there is none.
 *
 * By the time the model is called, every tool call of a finished turn has a
 * result: the tools node runs them all first, and a call parked on an
 * approval interrupt runs on resume before the model is called again. So a
 * call still unanswered here belongs to a run that was cut off between the
 * model turn and its tools (`recursionLimit`, an abort, a crash), and the
 * checkpoint keeps it. Providers refuse that history (OpenAI: "An assistant
 * message with 'tool_calls' must be followed by tool messages"), which would
 * fail every later turn on the thread. Only the model's view is repaired; the
 * checkpoint is left as it is.
 */
export function answerDanglingToolCalls(messages: BaseMessage[]): BaseMessage[] {
  const answered = new Set(
    messages.flatMap((message) => (isToolMessage(message) ? [message.tool_call_id] : [])),
  )
  const dangling = (message: BaseMessage) => {
    if (!isAIMessage(message)) return []
    const providerIds = new Set(
      normalizeProviderMessage(message, { messageId: message.id ?? "" }).calls.map(
        (call) => call.id,
      ),
    )
    return (message.tool_calls ?? []).filter(
      (call): call is typeof call & { id: string } =>
        call.id !== undefined && !answered.has(call.id) && !providerIds.has(call.id),
    )
  }
  if (!messages.some((message) => dangling(message).length > 0)) return messages

  const repaired: BaseMessage[] = []
  let pending: ToolMessage[] = []
  for (const message of messages) {
    // A call's results must follow its assistant message before anything
    // else, so the stand-ins go after any results the turn did record.
    if (!isToolMessage(message)) {
      repaired.push(...pending)
      pending = []
    }
    repaired.push(message)
    pending.push(
      ...dangling(message).map(
        (call) =>
          new ToolMessage({
            status: "error",
            content:
              "Error: the run ended before this tool call returned a recorded result. Its execution and effects are unknown; do not retry it automatically.",
            name: call.name,
            tool_call_id: call.id,
          }),
      ),
    )
  }
  repaired.push(...pending)
  return repaired
}

/**
 * The error result the model reads when a tool fails, in the exact form
 * LangGraph's prebuilt `ToolNode` produced. Without this, `createAgent` treats
 * a tool error that escapes `wrapToolCall` as fatal, and the error messages it
 * builds itself carry no `status`, so nothing downstream (the returnDirect
 * check here, the adapter's root-tool-error projection) could tell a failed
 * call from a successful one.
 *
 * Arguments that fail the tool's schema arrive as LangChain's
 * `ToolInvocationError`, whose message embeds the original error's stack, and
 * with it paths on the server's disk. Only the original error's message is used.
 */
export function toolErrorMessage(
  error: unknown,
  name: string,
  id: string | undefined,
): ToolMessage {
  const cause = ToolInvocationError.isInstance(error) ? error.toolError : error
  const message = cause instanceof Error ? cause.message : String(cause)
  return new ToolMessage({
    status: "error",
    content: `Error: ${message}\n Please fix your mistakes.`,
    name,
    tool_call_id: id ?? "",
  })
}

function loopEntryMiddleware(options: B4AgentMiddlewareOptions): AgentMiddleware | undefined {
  const { returnDirectToolNames, summarization } = options
  if (returnDirectToolNames.size === 0 && !summarization) return undefined
  // The summarizer's model gets the route's `retry` too, as its `maxRetries`.
  const summarize = summarization
    ? buildSummarizationHook(summarization, {
        maxRetries: providerMaxRetries(options.retry ?? resolveModelRetryPolicy(undefined)),
      })
    : undefined

  return createMiddleware({
    name: "B4LoopEntry",
    stateSchema: z.object({
      [LLM_INPUT_MESSAGES]: z.any().optional(),
      ...(summarization ? { runningSummary: z.any().optional() } : {}),
    }),
    beforeModel: {
      canJumpTo: ["end"],
      hook: async (state, runtime) => {
        const messages = (state as { messages: BaseMessage[] }).messages
        if (endsOnReturnDirect(messages, returnDirectToolNames))
          return endWithoutAnswer(options.finalizeAnswer)
        if (!summarize) return undefined
        const result = await summarize(
          {
            messages,
            ...((state as { runningSummary?: RunningSummary }).runningSummary
              ? { runningSummary: (state as { runningSummary: RunningSummary }).runningSummary }
              : {}),
          },
          runtime.signal ? { signal: runtime.signal } : undefined,
        )
        return {
          [LLM_INPUT_MESSAGES]: result.llmInputMessages ?? null,
          ...(result.runningSummary ? { runningSummary: result.runningSummary } : {}),
        }
      },
    },
  }) as AgentMiddleware
}

/**
 * Whether the tool results the model is about to read include a successful
 * result from a `returnDirect` tool. A failed call goes back to the model so
 * it can correct the call and retry; the first success ends the run. Only the
 * trailing tool results count: they are this turn's, and an earlier turn's
 * result already had its chance to end the run.
 */
export function endsOnReturnDirect(
  messages: readonly BaseMessage[],
  returnDirectToolNames: ReadonlySet<string>,
): boolean {
  if (returnDirectToolNames.size === 0) return false
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i]
    if (message === undefined || !isToolMessage(message)) break
    if (
      message.name !== undefined &&
      message.status !== "error" &&
      returnDirectToolNames.has(message.name)
    ) {
      return true
    }
  }
  return false
}
