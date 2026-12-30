import type { CtaId } from "../../lib/analytics/events"
import type { LogoRow } from "../framework/logos"

/* Home page copy. Claims follow content/docs/app and the b4app source; keep its
   limits and words in step. A .tsx file so the lastmod script counts it as home
   page content. */

export const REQUIREMENT = "Apple silicon, macOS 26 or later"

export const APP_REPOSITORY_URL = "https://github.com/cacheplane/b4app"

interface CopyLink {
  readonly label: string
  readonly href: string
  readonly ctaId: CtaId
}

export const HERO_FILM =
  "The Agent Workspace window. Codex, Claude Code and B4 threads share one sidebar. One of them stops to ask before it runs a command, the request is allowed once from its card, and the thread goes back to work."

/** Names without a file in public/logos are shown as names. */
export const WORKS_WITH: readonly LogoRow[] = [
  {
    label: "Agents",
    items: [
      // The makers' marks, beside the names of the products the app runs.
      { slug: "openai", name: "Codex", href: "/docs/app/codex" },
      { slug: "anthropic", name: "Claude Code", href: "/docs/app/claude-code" },
      { slug: "agent-workspace", name: "B4", href: "/docs/app/b4-agents", asSupplied: true },
    ],
  },
  {
    label: "Sign in",
    items: [
      {
        slug: "passkey",
        name: "Passkey",
        href: "/docs/app/install#sign-in-to-the-app",
        nameOnly: true,
      },
      {
        slug: "apple",
        name: "Apple",
        href: "/docs/app/install#sign-in-to-the-app",
        nameOnly: true,
      },
    ],
  },
  {
    label: "Install",
    items: [
      {
        slug: "direct-download",
        name: "Direct download",
        href: "/docs/app/install#download-the-app",
        nameOnly: true,
      },
      {
        slug: "homebrew",
        name: "Homebrew",
        href: "/docs/app/install#install-with-homebrew",
        nameOnly: true,
      },
    ],
  },
  {
    label: "Previews",
    items: [{ slug: "langsmith", name: "LangSmith", href: "/docs/app/b4-agents#private-previews" }],
  },
]

export type CapabilityId =
  | "together"
  | "attended"
  | "readable"
  | "organized"
  | "saved"
  | "previewed"

export interface HomeCapability {
  readonly id: CapabilityId
  readonly title: string
  /** At most two sentences. */
  readonly copy: string
  /** What the film shows, read once the film exists. */
  readonly film: string
  /** What the capture shows, read once shot-<id>.png exists. */
  readonly shot: { readonly alt: string; readonly caption: string }
  readonly link: CopyLink
}

export const capabilities: readonly HomeCapability[] = [
  {
    id: "together",
    title: "Together.",
    copy: "Codex, Claude Code and your B4 agents share one sidebar. Codex and Claude Code run with the installs and logins already on your Mac.",
    film: "Settings lists three connections: a B4 agent, Codex and Claude Code. Back in the window, the pointer rests on three threads in the sidebar, and a panel names the agent behind each.",
    shot: {
      alt: "The Connections page in Agent Workspace settings, listing a B4 agent, Codex and Claude Code, signed in to a sample account.",
      caption: "Three connections in Agent Workspace, on a sample account.",
    },
    link: {
      label: "Start with your agent",
      href: "/docs/app#start-with-your-agent",
      ctaId: "home_together_docs",
    },
  },
  {
    id: "attended",
    title: "Attended.",
    copy: "The sidebar counts the threads that need you, are working or have finished. Approve a short Codex or Claude Code command from its card, without opening the thread.",
    film: "The sidebar counts one thread that needs you. Its card asks to run a command. Allow once is chosen, the card leaves, and the thread is counted as working.",
    shot: {
      alt: "The Agent Workspace window. A card in the sidebar asks to run a command, with buttons to allow it once or deny it.",
      caption: "Agent Workspace with a thread waiting for an answer.",
    },
    link: {
      label: "How to answer an agent",
      href: "/docs/app/first-conversation#respond-when-the-agent-needs-you",
      ctaId: "home_attended_docs",
    },
  },
  {
    id: "readable",
    title: "Readable.",
    copy: "Each turn keeps its tool calls with its answer. Open a Codex or Claude Code call to see what it was asked and what came back, and stop a run from the thread.",
    film: "In one thread, an agent runs a command. The call is opened to show what it was asked and what came back, and then the agent answers.",
    shot: {
      alt: "The Agent Workspace window, open on a thread that shows a turn's tool calls with its answer.",
      caption: "Agent Workspace on a turn and its tool calls.",
    },
    link: {
      label: "How a turn works",
      href: "/docs/app/first-conversation#understand-a-turn",
      ctaId: "home_readable_docs",
    },
  },
  {
    id: "organized",
    title: "Organized.",
    copy: "A conversation takes its title from your first message. Rename it, pin it or archive it, and search titles from the command palette.",
    film: "A new thread takes its title from the first message. It is renamed, another thread is pinned, a finished one is archived, and the command palette finds a thread by its title.",
    shot: {
      alt: "The Agent Workspace window with the command palette open over the threads.",
      caption: "Agent Workspace searching threads by title.",
    },
    link: {
      label: "Name and find conversations",
      href: "/docs/app/manage-work#name-and-find-conversations",
      ctaId: "home_organized_docs",
    },
  },
  {
    id: "saved",
    title: "Saved.",
    copy: "Start Project sync, and a B4 project is saved to your hub as you edit it. Restore a snapshot as a copy in a new folder, and the files you have now stay as they are.",
    film: "A file in a B4 project is edited. Project sync goes from waiting to saved, with a new generation number. An earlier snapshot is then restored as a copy in a new folder.",
    shot: {
      alt: "Snapshot history in Agent Workspace, with two saved generations and a Restore button on each.",
      caption: "Snapshot history for a synced project.",
    },
    link: {
      label: "Set up Project sync",
      href: "/docs/app/b4-agents#project-sync",
      ctaId: "home_saved_docs",
    },
  },
  {
    id: "previewed",
    title: "Previewed.",
    copy: "If your hub’s operator allows previews for a B4 project, and you approve them on your Mac, edits to the agent files it lists can become private LangSmith deployments. Publishing stays manual.",
    film: "Private previews are turned on for a B4 project. An edit to its agent is built and becomes a private LangSmith deployment. Nothing is published.",
    shot: {
      alt: "Project sync in Agent Workspace. One project has a private preview queued, and another is backup only.",
      caption: "A private preview, queued.",
    },
    link: {
      label: "How private previews work",
      href: "/docs/app/b4-agents#private-previews",
      ctaId: "home_previewed_docs",
    },
  },
]

/** The commands of content/docs/app/install.mdx. */
export const HOMEBREW = `brew tap cacheplane/tap
brew trust --cask cacheplane/tap/agent-workspace
brew install --cask cacheplane/tap/agent-workspace`

/** The first request of content/docs/app/first-conversation.mdx. */
export const FIRST_REQUEST =
  "Explain what this project does and where its main entry point is. Do not change any files."

export const ownership = [
  {
    title: "On your Mac.",
    copy: "Codex and Claude Code run here, in your folders. A B4 agent runs on its own server, on this Mac or elsewhere. Your project files are not copied to the hub unless you start Project sync, which leaves .env files out.",
  },
  {
    title: "On the hub.",
    copy: "Conversations sync to your account, and they can include file contents or command output. Snapshots of a B4 project are there only if you start Project sync.",
  },
  {
    title: "In separate accounts.",
    copy: "Your app account connects your devices. Your Codex and Claude Code logins stay with those tools.",
  },
] as const

interface HomeQuestion {
  readonly question: string
  readonly answer: readonly string[]
  readonly link: CopyLink
}

export const questions: readonly HomeQuestion[] = [
  {
    question: "Which agents work with it?",
    answer: [
      "Codex, Claude Code, and agents built with B4. You need at least one of them set up. If you already use Codex or Claude Code, you do not need to build a B4 agent.",
    ],
    link: { label: "About Agent Workspace", href: "/docs/app", ctaId: "home_question_agents" },
  },
  {
    question: "Will my terminal conversations show up?",
    answer: [
      "Not by themselves. The app manages the conversations you start in it, and does not automatically import the ones you had in a terminal. You can keep using Codex and Claude Code there too.",
    ],
    link: {
      label: "Start new work",
      href: "/docs/app/codex#start-new-work",
      ctaId: "home_question_terminal",
    },
  },
  {
    question: "Where do my agents run?",
    answer: [
      "On your Mac. Agent Workspace starts Codex, Claude Code and your B4 project servers there, so the Mac has to be awake. You can also connect a B4 server that runs somewhere else over HTTPS.",
    ],
    link: {
      label: "Where the work runs",
      href: "/docs/app#where-the-work-runs",
      ctaId: "home_question_runs",
    },
  },
  {
    question: "What leaves my Mac?",
    answer: [
      "Your agents send requests to their model providers, as they do in a terminal. Conversations in the app sync to the hub so your devices can show them.",
      "Project files are only copied to the hub if you start Project sync for that folder. A conversation can still include file contents or command output.",
    ],
    link: {
      label: "What leaves the Mac",
      href: "/docs/app/accounts-and-data#what-leaves-the-mac",
      ctaId: "home_question_data",
    },
  },
  {
    question: "What is the account for?",
    answer: [
      "It connects your devices and holds your conversations and project backups. You sign in with a passkey or your Apple ID. It is separate from your Codex and Claude logins, which stay with those tools.",
    ],
    link: {
      label: "Your app account",
      href: "/docs/app/accounts-and-data#your-app-account",
      ctaId: "home_question_account",
    },
  },
  {
    question: "Is there an iPhone app?",
    answer: [
      "It is coming soon, for iOS 26 or later. It will show your threads and send your answers to the Mac. The agents still run on the Mac.",
    ],
    link: {
      label: "About the iPhone app",
      href: "/docs/app/iphone",
      ctaId: "home_question_iphone",
    },
  },
  {
    question: "What does Project sync copy?",
    answer: [
      "Your src, test and tests folders, AGENTS.md, b4.config.ts, tsconfig.json, package.json and package-lock.json. From those folders it takes TypeScript, JavaScript, JSON, Markdown and text files. Anything else is left out, so a restored copy can be missing your README or images.",
      "Your .env files, installed packages and the agent’s runtime workspace stay on the Mac. Check your source for secrets before you start.",
    ],
    link: {
      label: "What it copies",
      href: "/docs/app/b4-agents#what-it-copies",
      ctaId: "home_question_sync_files",
    },
  },
  {
    question: "Which projects can I sync?",
    answer: [
      "Standalone B4 projects that use npm and list @langchain/langgraph-sdk in their dependencies. A new project from npm create b4-app does not list it yet, so add it first.",
      "Another package manager’s lock file, npm workspaces, overrides, install scripts and a middleware file are not supported yet.",
      "You can sync up to 8 folders. Each can hold up to 1,000 files, 2 MiB per file and 8 MiB in total. One Mac saves each project. Another Mac on the same account can restore a copy.",
    ],
    link: {
      label: "What it refuses",
      href: "/docs/app/b4-agents#what-it-refuses",
      ctaId: "home_question_sync_projects",
    },
  },
]
