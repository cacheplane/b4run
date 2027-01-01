import type { PromptFragment } from "./types.js"

/**
 * The form of a capability's prompt fragment that fits an agent's tools, or
 * undefined when the capability has nothing to say without them.
 *
 * A capability contributes its tools and its prompt text together, but the
 * agent may not keep the tools: a subagent's are withheld by default, and any
 * route can deny them. Text that still names one tells the model to call a tool
 * it does not have. The runtime runs every capability's fragment through this
 * once the agent's tool set is final.
 */
export function promptFragmentForTools(
  fragment: PromptFragment,
  toolNames: ReadonlySet<string>,
): PromptFragment | undefined {
  let candidate: PromptFragment | undefined = fragment
  while (candidate?.namesTools?.some((name) => !toolNames.has(name))) {
    candidate = candidate.withoutTools
  }
  return candidate
}
