/** Something written for a model, and the tools its text names. */
export interface ToolAware<T> {
  /** Every tool the text names. Used only for an agent that has all of them. */
  readonly namesTools?: readonly string[]
  /**
   * What to use instead for an agent that lacks one of `namesTools`. Omit it
   * when the text is no use without the tools: it is then left out.
   */
  readonly withoutTools?: T
}

/** A piece of text for a model that may depend on which tools the agent has. */
export interface ToolAwareText extends ToolAware<ToolAwareText> {
  readonly text: string
}

/**
 * The form of `value` that fits an agent's tools, or undefined when nothing is
 * left to say without them.
 *
 * An agent may not keep the tools a capability contributes: a subagent's are
 * withheld by default, and any route can deny them. Text that still names one
 * tells the model to call a tool it does not have. Capability prompt text,
 * capability tool descriptions and the offloaded-output stub all go through
 * this once the agent's tool set is final.
 */
export function fitToTools<T extends ToolAware<T>>(
  value: T,
  toolNames: ReadonlySet<string>,
): T | undefined {
  let candidate: T | undefined = value
  while (candidate?.namesTools?.some((name) => !toolNames.has(name))) {
    candidate = candidate.withoutTools
  }
  return candidate
}

/** The parts that fit an agent's tools, joined as written. */
export function textForTools(
  parts: readonly ToolAwareText[],
  toolNames: ReadonlySet<string>,
): string {
  return parts.map((part) => fitToTools(part, toolNames)?.text ?? "").join("")
}
