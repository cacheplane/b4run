export interface FileList {
  /** The folder the paths start from. */
  readonly root: string
  readonly files: readonly { readonly path: string; readonly note: string }[]
}

/** The support-bot route: every file under fixtures/support-bot/src/app/support-bot. */
export const ROUTE_FILES: FileList = {
  root: "src/app/support-bot/",
  files: [
    { path: "index.ts", note: "the agent" },
    { path: "memory.ts", note: "memory" },
    { path: "tools/refundOrder.ts", note: "a tool" },
  ],
}

/**
 * What `b4 build` writes for the two default targets. workspace.json holds what the
 * Node server needs to rebuild its workspace; for this app, which has none, it is `null`.
 */
export const BUILD_FILES: FileList = {
  root: "support-bot/",
  files: [
    { path: "Dockerfile", note: "Node" },
    { path: ".b4/build/server.mjs", note: "Node" },
    { path: ".b4/build/modules.mjs", note: "Node" },
    { path: ".b4/build/workspace.json", note: "Node" },
    { path: ".b4/build/langgraph.json", note: "LangSmith" },
    { path: ".b4/build/support-bot.ts", note: "LangSmith" },
  ],
}
