import type { CtaId } from "../../lib/analytics/events"
import type { ClipName } from "./clips"
import { BUILD_FILES, type FileList, ROUTE_FILES } from "./file-lists"
import type { FixtureId } from "./fixtures"
import type { ShotFile } from "./shots"

/** A real capture of Agent Workspace. public/media/framework/shots.json says how it was made. */
export interface Shot {
  readonly file: ShotFile
  readonly alt: string
  readonly caption: string
}

export interface Capability {
  readonly id: Exclude<ClipName, "hero">
  readonly title: string
  /** At most two sentences, in the words of docs/marketing/framework-positioning.md. `x` is code. */
  readonly copy: string
  readonly code: FixtureId
  /** 1-based lines to highlight. */
  readonly lines?: readonly number[]
  /** What the film shows. Read once the film exists (clips.ts). */
  readonly film: string
  readonly shot?: Shot
  /** Files shown with the code, above it or below. */
  readonly files?: { readonly place: "above" | "below"; readonly list: FileList }
  readonly links: readonly {
    readonly label: string
    readonly href: string
    readonly ctaId: CtaId
  }[]
}

export const capabilities: readonly Capability[] = [
  {
    id: "files",
    title: "Files.",
    copy: "A folder is a route. A file in `tools/` is a tool: its name, comment and type are what the model sees.",
    code: "tool",
    film: "The support-bot folder opens to tools/refundOrder.ts. The file's name, its comment and its input type move into a list headed What the model sees, as the tool's name, description and parameters.",
    files: { place: "above", list: ROUTE_FILES },
    links: [
      { label: "Routes", href: "/docs/routes", ctaId: "framework_files_routes" },
      { label: "Tools", href: "/docs/tools", ctaId: "framework_files_tools" },
    ],
  },
  {
    id: "guarded",
    title: "Guarded.",
    copy: "One line makes a tool ask first. The built-in file and shell tools can run in a per-thread sandbox on Docker or Kubernetes.",
    code: "approval",
    lines: [7],
    film: "Someone asks the agent to refund order 1042. The run stops on a request to use refundOrder. They choose Allow once, and the agent replies that it refunded $48.00.",
    shot: {
      file: "shot-approval.png",
      alt: "The Agent Workspace window. Asked to refund order 1042, the agent has stopped. A card names the refundOrder tool and order 1042, with two buttons, Allow once and Deny.",
      caption: "Agent Workspace asking before refundOrder runs.",
    },
    links: [
      {
        label: "Tool approval",
        href: "/docs/permissions#per-tool-approval",
        ctaId: "framework_guarded_permissions",
      },
      {
        label: "Sandbox",
        href: "/docs/sandbox#whats-isolated",
        ctaId: "framework_guarded_sandbox",
      },
    ],
  },
  {
    id: "durable",
    title: "Durable.",
    copy: "Threads and checkpoints persist in SQLite by default, or in Postgres, and long-term memory is its own typed store. A run waiting on a tool approval survives a server restart when its stores do, and resumes when you answer.",
    code: "memory",
    film: "Asked to refund order 1042, a run stops for approval. The server is stopped and started again with npx b4 start. The same request is still waiting. It is answered once, and the run ends with $48.00 refunded.",
    links: [
      { label: "Persistence", href: "/docs/persistence", ctaId: "framework_durable_persistence" },
      {
        label: "Long-term memory",
        href: "/docs/memory/long-term",
        ctaId: "framework_durable_memory",
      },
    ],
  },
  {
    id: "protocols",
    title: "Open protocols.",
    copy: "Your agent speaks Agent Protocol and AG-UI under `b4 dev`, `b4 start` and the Node build, so a client of either one can drive it. Other targets serve less.",
    code: "protocol",
    film: "One support-bot server answers the same question twice. First it streams events over Agent Protocol, then over AG-UI, and both end with the same reply.",
    shot: {
      file: "shot-thread.png",
      alt: "The Agent Workspace window. Asked whether three orders have shipped, the agent has listed two as sent and one as still being packed, and its reply is part way through. A box under it says Working, lookupOrder.",
      caption: "Agent Workspace on a thread, over Agent Protocol.",
    },
    links: [
      {
        label: "Agent Protocol",
        href: "/docs/dev-server/agent-protocol",
        ctaId: "framework_protocols_agent_protocol",
      },
      { label: "AG-UI", href: "/docs/ag-ui", ctaId: "framework_protocols_ag_ui" },
      {
        label: "By target",
        href: "/docs/deployment#choose-a-target",
        ctaId: "framework_protocols_targets",
      },
    ],
  },
  {
    id: "visible",
    title: "Visible.",
    copy: "Over AG-UI, every tool call streams as a typed step, so a client can show the work. On routes that allow it, a client can ask an OpenAI or Anthropic model for a reply that matches its JSON Schema.",
    code: "reply",
    film: "Asked to refund order 1042, a run streams b4.step events. lookupOrder, then refundOrder, go from running to completed, and the reply fills the two fields of the requested schema.",
    shot: {
      file: "shot-steps.png",
      alt: "The Agent Workspace window. The agent has checked and refunded order 1042. Under its reply, a list headed 2 steps names lookupOrder and refundOrder, each with a check mark.",
      caption: "Agent Workspace listing the tools a run called.",
    },
    links: [
      { label: "Steps", href: "/docs/ag-ui#step-events", ctaId: "framework_visible_steps" },
      {
        label: "Structured replies",
        href: "/docs/ag-ui#response-schema",
        ctaId: "framework_visible_replies",
      },
      {
        label: "Tracing",
        href: "/docs/observability",
        ctaId: "framework_visible_traces",
      },
    ],
  },
  {
    id: "tested",
    title: "Tested.",
    copy: "Tests and evals replay saved model replies, scripted or recorded, instead of calling a model. Your tools really run, and a live run is a local opt-in.",
    code: "test",
    film: "A test scripts the model's reply and expects the run to stop for approval. npx vitest run passes it in 347 milliseconds.",
    links: [
      { label: "Testing agents", href: "/docs/testing-agents", ctaId: "framework_tested_tests" },
      { label: "Evals", href: "/docs/evals", ctaId: "framework_tested_evals" },
    ],
  },
  {
    id: "shipped",
    title: "Shipped.",
    copy: "One build writes a Node server and the files LangSmith deploys. Name Hono or Vercel in `build.targets` to build for those instead.",
    code: "build",
    film: "npx b4 build finishes, and its files appear: three for Node and two for LangSmith.",
    files: { place: "below", list: BUILD_FILES },
    links: [
      {
        label: "Deployment targets",
        href: "/docs/deployment#choose-a-target",
        ctaId: "framework_shipped_deployment",
      },
    ],
  },
]
