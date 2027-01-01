"use client"

/*
 * Client figures, loaded only by the post that shows them.
 *
 * Next puts every client component a route can reach in that route's bundle, so
 * a static import would send each post every other post's figures. A `dynamic()`
 * import made here, in a client module, is its own chunk, and the server still
 * renders the figure's opening state.
 *
 * Import a post's figures from its folder's `index.ts`, so they share one chunk,
 * and write the `import()` inside each `dynamic()` call: Next reads it there to
 * send the figure's styles and script with the page.
 *
 * Export each by name (the server cannot read inside an object exported from a
 * client module), then add it to `blog-mdx-components.tsx` or `lead-figures.tsx`.
 */
import dynamic from "next/dynamic"

export const ToolStepEndings = dynamic(() =>
  import("./release-0-15").then((m) => m.ToolStepEndings),
)

export const ScriptedRun = dynamic(() => import("./release-0-4").then((m) => m.ScriptedRun))

export const WouldTestNotice = dynamic(() => import("./release-0-4").then((m) => m.WouldTestNotice))

export const CallGates = dynamic(() => import("./release-0-8").then((m) => m.CallGates))

export const SchemaApplied = dynamic(() => import("./release-0-12").then((m) => m.SchemaApplied))

export const AfterHook = dynamic(() => import("./release-0-12").then((m) => m.AfterHook))

export const ReturnDirect = dynamic(() => import("./release-0-12").then((m) => m.ReturnDirect))

export const ReloadMidApproval = dynamic(() =>
  import("./release-0-14").then((m) => m.ReloadMidApproval),
)

export const ThreadSandboxes = dynamic(() =>
  import("./release-0-13").then((m) => m.ThreadSandboxes),
)

export const WorkspaceHandover = dynamic(() =>
  import("./release-0-13").then((m) => m.WorkspaceHandover),
)

export const RenameInput = dynamic(() => import("./why-we-built-b4").then((m) => m.RenameInput))

export const FolderGrows = dynamic(() => import("./app-router").then((m) => m.FolderGrows))

export const ConversationRestart = dynamic(() =>
  import("./eve-shape").then((m) => m.ConversationRestart),
)

export const ApprovalRestart = dynamic(() => import("./eve-shape").then((m) => m.ApprovalRestart))

export const PoolScope = dynamic(() => import("./edge-pool").then((m) => m.PoolScope))

export const PoolLifetime = dynamic(() => import("./edge-pool").then((m) => m.PoolLifetime))

export const FactoryTests = dynamic(() => import("./software-factory").then((m) => m.FactoryTests))

export const WhichFix = dynamic(() => import("./code-fixer").then((m) => m.WhichFix))

export const ExactBytes = dynamic(() => import("./code-fixer").then((m) => m.ExactBytes))

export const ModelSwitch = dynamic(() => import("./twenty-questions").then((m) => m.ModelSwitch))

export const ProviderOutage = dynamic(() =>
  import("./twenty-questions").then((m) => m.ProviderOutage),
)

export const SlotSwitch = dynamic(() => import("./copilotkit-turn").then((m) => m.SlotSwitch))

export const WhoDecided = dynamic(() => import("./navlog").then((m) => m.WhoDecided))

export const VerdictFloor = dynamic(() => import("./navlog").then((m) => m.VerdictFloor))
