import recording from "./shown.json"

/*
 * Everything the App Router post's figures say. The figures' own words are
 * written here; files, tools, prompts and messages are read from shown.json,
 * which capture.mts derives from the recorded model requests. Do not retype one
 * here.
 */

const { stages, parent, child, returned } = recording

/** The first line of a prompt section, without its `#`. */
const headingOf = (section: string) => section.split("\n", 1)[0]?.replace(/^# /, "") ?? ""

/** What each stage added, in words. */
const SUMMARIES: Readonly<Record<string, string>> = {
  index: "A model and a prompt, and no tools",
  tool: "Adds one tool, and the prompt stays the same",
  plan: "Adds one tool and one prompt section",
  skill: "Adds one tool and one prompt section",
  subagent: "Adds one tool and one prompt section",
}

export interface FolderStage {
  readonly id: string
  /** What was just added to the folder, for the step line. */
  readonly title: string
  readonly summary: string
  readonly files: readonly { readonly path: string; readonly added: boolean }[]
  readonly tools: readonly {
    readonly name: string
    /** Set for the tools this stage added. */
    readonly description?: string
  }[]
  /** The prompt's parts: earlier ones by name, the one this stage added in full. */
  readonly prompt: readonly { readonly name: string; readonly text?: string }[]
}

const OWN_PROMPT = "From index.ts"

/** The same folder at five points, and the first request the model got at each. */
export const FOLDER_STAGES: readonly FolderStage[] = stages.map(({ id, files }, index) => {
  const soFar = stages.slice(0, index + 1)
  return {
    id,
    title: id === "subagent" ? "subagents/research/" : files.join(", "),
    summary: SUMMARIES[id] ?? "",
    files: soFar.flatMap((stage) => stage.files.map((path) => ({ path, added: stage.id === id }))),
    tools: soFar.flatMap((stage) =>
      stage.tools.map(({ name, description }) => ({
        name,
        ...(stage.id === id ? { description } : {}),
      })),
    ),
    prompt: soFar.flatMap((stage, at) =>
      stage.prompt
        ? [
            {
              name: at === 0 ? OWN_PROMPT : headingOf(stage.prompt),
              ...(stage.id === id ? { text: stage.prompt } : {}),
            },
          ]
        : [],
    ),
  }
})

export const FOLDER_COPY = {
  folder: "src/app/support/",
  request: "What the model was sent",
  tools: "Tools",
  prompt: "System prompt",
  noTools: "None",
  added: "Added",
  unchanged: "Unchanged",
} as const

interface RequestField {
  readonly label: string
  readonly value: string
  readonly note?: string
}

const sections = stages.slice(1).flatMap(({ prompt }) => (prompt ? [headingOf(prompt)] : []))

/** The first request of each agent in one delegation. */
export const DELEGATION: {
  readonly parent: readonly RequestField[]
  readonly child: readonly RequestField[]
  readonly returned: string
} = {
  parent: [
    {
      label: "System prompt",
      value: stages[0]?.prompt ?? "",
      note: `Then the sections ${sections.join(", ")}`,
    },
    { label: "Message", value: parent.message, note: "Written by the customer" },
    { label: "Tools", value: parent.tools.join(", ") },
  ],
  child: [
    { label: "System prompt", value: child.prompt, note: "No other sections" },
    { label: "Message", value: child.message, note: "Written by the parent's model" },
    { label: "Tools", value: child.tools.join(", ") },
  ],
  returned,
}

export const DELEGATION_COPY = {
  parent: "The parent's request (support)",
  child: "The child's request (research)",
  returned: "What came back to the parent",
} as const
