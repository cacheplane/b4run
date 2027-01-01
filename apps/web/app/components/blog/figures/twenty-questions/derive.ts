import { MODELS, type Recording } from "./observe"

/*
 * The part of the recording the figures show, so readers don't download 600
 * orders. Anything a figure would say wrongly about a changed recording throws.
 */

const only = (values: readonly string[], what: string): string => {
  const [value, ...others] = [...new Set(values)]
  if (value === undefined || others.length > 0) throw new Error(`Expected one ${what}`)
  return value
}

export function shownIn({
  version,
  observed: { models, list, outages },
  waits,
}: Recording & { readonly version: string }) {
  const [base, bigger] = MODELS
  const runOf = (id: (typeof MODELS)[number]) => {
    const { requests, returned, waiting } = models[id]
    const [first] = requests
    if (!first) throw new Error(`${id} was sent nothing`)
    return {
      model: only(
        requests.map(({ model }) => model),
        "model",
      ),
      requests: requests.length,
      prompt: first.messages[0]?.content ?? "",
      message: first.messages[1]?.content ?? "",
      tools: only(
        requests.map(({ tools }) => tools.map((tool) => tool.function.name).join(", ")),
        "tool list",
      ),
      returned,
      waiting: waiting.map(({ detail }) => ("toolName" in detail ? detail.toolName : "")),
    }
  }
  /** Top-level fields of the request body that differ between the two models, in any request. */
  const requestsOf = (id: (typeof MODELS)[number]) =>
    models[id].requests as unknown as readonly Readonly<Record<string, unknown>>[]
  const fields = [...new Set(MODELS.flatMap(requestsOf).flatMap(Object.keys))]
  const changed = fields.filter((field) =>
    requestsOf(base).some(
      (request, index) =>
        JSON.stringify(request[field]) !== JSON.stringify(requestsOf(bigger)[index]?.[field]),
    ),
  )

  const sizes = ({ requests }: typeof list.inline) => requests.map(({ chars }) => chars)
  const EXCERPT = 180
  const outageOf = (id: keyof typeof waits) => {
    const { statuses, events } = outages[id]
    return {
      statuses,
      waits: waits[id],
      tools: events.flatMap(({ toolCallName }) => toolCallName ?? []),
      results: events.filter(({ type }) => type === "TOOL_CALL_RESULT").length,
      text: events
        .filter(({ type }) => type === "TEXT_MESSAGE_CONTENT")
        .map(({ delta }) => delta ?? "")
        .join(""),
      end: events.at(-1)?.type ?? "",
      ...(events.at(-1)?.message === undefined ? {} : { error: events.at(-1)?.message }),
    }
  }
  return {
    version,
    models: { base: runOf(base), bigger: runOf(bigger), fields, changed },
    list: {
      inline: {
        sizes: sizes(list.inline),
        chars: list.inline.result.length,
        excerpt: list.inline.result.slice(0, EXCERPT),
      },
      offloaded: {
        sizes: sizes(list.offloaded),
        chars: list.offloaded.result.length,
        excerpt: list.offloaded.result,
      },
    },
    outages: {
      once: outageOf("once"),
      recovered: outageOf("recovered"),
      down: outageOf("down"),
    },
  }
}
