import type { Observed, STAGES } from "./observe"

/*
 * The part of the recording the figures show, so readers don't download the rest.
 * Each stage keeps only what it added. A stage that changed or removed something
 * an earlier one sent would break the post's idea, so that throws.
 */

interface Recording extends Pick<Observed, "stages" | "delegated"> {
  readonly version: string
  readonly files: typeof STAGES
}

const contentOf = (
  request: Observed["stages"][number]["request"] | undefined,
  role: string,
): string => request?.messages.find((message) => message.role === role)?.content ?? ""

export function shownIn({ version, files, stages, delegated }: Recording) {
  let prompt = ""
  let tools: Observed["stages"][number]["request"]["tools"] = []
  const added = stages.map(({ id, request }, index) => {
    const sent = contentOf(request, "developer")
    const kept = JSON.stringify(request.tools.slice(0, tools.length)) === JSON.stringify(tools)
    if (!sent.startsWith(prompt) || !kept) throw new Error(`${id} changed what came before it`)
    const stage = {
      id,
      files: files[index]?.adds.map(({ path }) => path) ?? [],
      prompt: sent.slice(prompt.length).trim(),
      tools: request.tools
        .slice(tools.length)
        .map(({ name, description }) => ({ name, description })),
    }
    prompt = sent
    tools = request.tools
    return stage
  })

  // The delegating turn starts from the same folder, so its prompt is the last stage's.
  const [parent, child, , parentAgain] = delegated.requests
  if (contentOf(parent, "developer") !== prompt) throw new Error("The parent's prompt moved")
  const request = (from: typeof parent) => ({
    message: contentOf(from, "user"),
    tools: from?.tools.map(({ name }) => name) ?? [],
  })
  return {
    version,
    stages: added,
    parent: request(parent),
    child: { prompt: contentOf(child, "developer"), ...request(child) },
    returned: contentOf(parentAgain, "tool"),
  }
}
