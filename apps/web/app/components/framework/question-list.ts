import type { CtaId } from "../../lib/analytics/events"

export interface Question {
  readonly question: string
  /** At most three sentences, from content/docs/faq.mdx and the positioning doc. */
  readonly answer: string
  readonly link: { readonly label: string; readonly href: string; readonly ctaId: CtaId }
}

export const questions: readonly Question[] = [
  {
    question: "How is B4 different from using LangGraph directly?",
    answer:
      "LangGraph.js still runs the graph. B4 adds the conventions around it: file-system routes, type inference, a dev server and a build step. If you don’t want LangGraph, B4 is the wrong tool.",
    link: {
      label: "Where B4 ends and LangGraph begins",
      href: "/docs/mental-model#where-b4run-ends-and-langgraph-begins",
      ctaId: "framework_question_langgraph",
    },
  },
  {
    question: "Can I keep my existing graph?",
    answer:
      "Yes. Create a route, export your StateGraph from its `index.ts` as `graph`, and move one graph at a time. Tools, prompts and model providers come along unchanged, but a checkpointer needs adapting, and approvals and saved threads need an `agent()` route.",
    link: {
      label: "Migrate from LangGraph",
      href: "/docs/migrating-from-langgraph",
      ctaId: "framework_question_migrate",
    },
  },
  {
    question: "What does it take to run in production?",
    answer:
      "B4 is pre-1.0 and its API is still changing, so pin a version and read the release notes before each upgrade. The smallest setup is one Node process with its `.b4/` and `workspace/` folders on a durable disk, behind your own authentication. Before you move to instances without that disk, move checkpoints, threads and approvals to Postgres, and give long-term memory and workspace files shared storage of their own.",
    link: {
      label: "Production topology",
      href: "/docs/production-topology",
      ctaId: "framework_question_production",
    },
  },
  {
    question: "How does it relate to Agent Workspace?",
    answer:
      "The framework is how you build and run an agent, in your own repository. Agent Workspace is a separate Mac app for working with agents, including B4 agents, Codex and Claude Code. Neither one requires the other.",
    link: {
      label: "About Agent Workspace",
      href: "/docs/app",
      ctaId: "framework_question_app",
    },
  },
]
