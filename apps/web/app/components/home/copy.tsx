/* Home page copy. Claims follow the b4app source; keep its limits and words in
   step. A .tsx file so the lastmod script counts it as home page content. */

import type { ReactNode } from "react"
import type { CtaId } from "../../lib/analytics/events"
import type { PhoneClipId } from "../phone/phone-clips"
import { HUB_SETUPS } from "./hub-setup"
import type { MacClipId } from "./mac-clips"

export const ARTICLE_COUNT = 3

interface Capability {
  readonly id: string
  readonly title: string
  readonly lead: string
  readonly copy: string
  readonly link: { readonly href: string; readonly label: string }
}

/* Why the app exists, in the owner's words: a problem for each chapter below, in their order. */
export const why = {
  title: "Why we built it.",
  lead: "Coding agents do real work now. Keeping up with several of them is the hard part.",
} as const

export const reasons = [
  {
    id: "scattered",
    title: "Agents everywhere.",
    copy: "One in a terminal tab, one in an editor, one in a project folder. It is hard to tell which is doing what.",
    link: { href: "#mac-title", label: "One Mac app" },
  },
  {
    id: "waiting",
    title: "Waiting on you.",
    copy: "An agent stops to ask before it runs a command. If you have left your desk, it waits until you are back.",
    link: { href: "#iphone-title", label: "Answer from your iPhone" },
  },
  {
    id: "stuck",
    title: "Stuck on one machine.",
    copy: "A conversation lives on the Mac that ran it, so nothing else can show it to you.",
    link: { href: "#hub-title", label: "A hub between your devices" },
  },
  {
    id: "unversioned",
    title: "No way back.",
    copy: "An agent you build is a folder. An edit that makes it worse is hard to undo, and hard to try before you publish it.",
    link: { href: "#capabilities-title", label: "Snapshots and previews" },
  },
] as const

export const folders = {
  title: "From your agent’s folder to LangSmith.",
  lead: "Keep working in your B4 project folder. The app saves snapshots to your hub as you edit. If your hub’s operator allows previews, approved edits can become private LangSmith deployments.",
} as const

export const capabilities = [
  {
    id: "synced",
    title: "Synced.",
    lead: "Choose a folder once.",
    copy: "As you edit, Project sync saves your B4 project’s source to your hub. The project has to stand alone and use npm. Your .env files and installed packages stay on the Mac.",
    link: {
      href: "/docs/app/b4-agents#project-sync",
      label: "Set up Project sync",
    },
  },
  {
    id: "versioned",
    title: "Versioned.",
    lead: "Go back to an earlier snapshot.",
    copy: "Each snapshot has a generation number. Open the history and restore one as a copy, in a new folder. The files you have now stay as they are.",
    link: {
      href: "/docs/app/b4-agents#history-and-restore",
      label: "How history and restore work",
    },
  },
  {
    id: "previewed",
    title: "Previewed.",
    lead: "Try an edit before you publish it.",
    copy: "If your hub’s operator allows previews for a project, approved edits can become private LangSmith deployments. Publishing stays manual.",
    link: {
      href: "/docs/app/b4-agents#private-previews",
      label: "How private previews work",
    },
  },
] as const satisfies readonly Capability[] as readonly (Capability & {
  readonly id: "synced" | "versioned" | "previewed"
})[]

interface PhoneSection {
  /** Its recording and the fallback for it: PHONE_CLIPS in components/phone. */
  readonly id: PhoneClipId
  readonly title: string
  readonly copy: string
  readonly link: { readonly href: string; readonly label: string; readonly ctaId: CtaId }
}

export const iphone = {
  title: "Follow your agents from your iPhone.",
  lead: "Your agents keep working on your Mac. The iPhone app shows you what they are doing, and sends your answers back.",
} as const

/** The iPhone chapter, a card each. Copy says only what the recordings show. */
export const iphoneSections: readonly PhoneSection[] = [
  {
    id: "follow",
    title: "Follow every thread.",
    copy: "The threads on your Mac, on your phone. See at a glance which ones need you, which are working and which have finished.",
    link: {
      href: "/docs/app/iphone",
      label: "How the iPhone app works",
      ctaId: "home_iphone_follow",
    },
  },
  {
    id: "answer",
    title: "Answer what’s waiting.",
    copy: "When an agent asks to run a command, read it and allow it once, allow it for the session, or deny it. Your answer goes to the Mac and the agent carries on.",
    link: {
      href: "/docs/app/first-conversation#respond-when-the-agent-needs-you",
      label: "How to answer an agent",
      ctaId: "home_iphone_answer",
    },
  },
  {
    id: "read",
    title: "Read the work.",
    copy: "Open any step to see the command the agent ran and what came back, then its answer. Check the result before you reply.",
    link: {
      href: "/docs/app/first-conversation#understand-a-turn",
      label: "How a turn works",
      ctaId: "home_iphone_read",
    },
  },
  {
    id: "notified",
    title: "Know when you’re needed.",
    copy: "A notification tells you when a thread is waiting for your approval. Tap it to open the thread and answer.",
    link: {
      href: "/docs/app/iphone#when-the-mac-is-unavailable",
      label: "How notifications work",
      ctaId: "home_iphone_notified",
    },
  },
]

interface MacSection {
  /** Its recording and the fallback for it: MAC_CLIPS. */
  readonly id: MacClipId
  readonly title: string
  readonly lead: string
  readonly copy: string
  readonly link: { readonly href: string; readonly label: string; readonly ctaId: CtaId }
}

export const mac = {
  title: "Your agents in one Mac app.",
  lead: "See what each agent is doing, answer the ones that are waiting, and read the work behind an answer.",
  link: { href: "/app", label: "See more of the Mac app", ctaId: "home_mac_app" },
} as const

/** The Mac chapter, a card each. Its claims are those of the same cards on /app. */
export const macSections: readonly MacSection[] = [
  {
    id: "together",
    title: "Together.",
    lead: "Codex, Claude Code and B4 in one sidebar.",
    copy: "Codex and Claude Code run with the installs and logins already on your Mac. Your B4 agents sit beside them.",
    link: {
      href: "/docs/app#start-with-your-agent",
      label: "Start with your agent",
      ctaId: "home_mac_together",
    },
  },
  {
    id: "attended",
    title: "Attended.",
    lead: "See which agents need you.",
    copy: "The sidebar counts the threads that need you, are working or have finished. Approve a Codex or Claude Code command from its card in the sidebar, or in the thread itself.",
    link: {
      href: "/docs/app/first-conversation#respond-when-the-agent-needs-you",
      label: "How to answer an agent",
      ctaId: "home_mac_attended",
    },
  },
  {
    id: "readable",
    title: "Readable.",
    lead: "Each turn keeps its tool calls with its answer.",
    copy: "Open a Codex or Claude Code call to see what it was asked and what came back, and stop a run from the thread.",
    link: {
      href: "/docs/app/first-conversation#understand-a-turn",
      label: "How a turn works",
      ctaId: "home_mac_readable",
    },
  },
]

interface HubSection {
  readonly id: "what" | "built" | "run" | "cloud"
  readonly title: string
  readonly lead?: string
  readonly copy: ReactNode
  readonly detail?: ReactNode
  readonly link?:
    | { readonly href: string; readonly label: string; readonly ctaId: CtaId }
    | readonly { readonly href: string; readonly label: string; readonly ctaId: CtaId }[]
}

export const hub = {
  title: "One hub between your Mac and iPhone.",
  lead: "The hub stores your conversations and relays between your devices. It never runs your agents. Use the one B4 hosts, or run your own.",
} as const

/* From b4app's README ("Hub (optional)"), docs/deployment-architecture.md and the two
   guides in HUB_SETUPS. Project sync is a separate service beside the hub
   (Preview/hub/README.md), and neither guide sets up a push sender (Hub/API.md, "Senders"). */
export const hubSections: readonly HubSection[] = [
  {
    id: "what",
    title: "What it does.",
    lead: "It stores and relays.",
    copy: "Your conversations go from the Mac to the iPhone, and your answers and edits come back. It can notify your iPhone when a thread needs you. A hub with Project sync set up also keeps snapshots of your B4 projects.",
    link: {
      href: "/docs/app/accounts-and-data#what-leaves-the-mac",
      label: "What leaves the Mac",
      ctaId: "home_hub_data",
    },
  },
  {
    id: "built",
    title: "How it’s built.",
    lead: "One service, written in Rust.",
    copy: "Unsafe code is forbidden in all three of its crates. It speaks JSON over HTTP, holds a WebSocket link to each device for the live relay, and keeps its data in PostgreSQL.",
    detail:
      "A device signs in with a token, and the hub stores only that token’s SHA-256. Every response carries a request id that its logs name too.",
    link: {
      href: "https://github.com/cacheplane/b4app/blob/main/Hub/API.md",
      label: "Read the hub’s API",
      ctaId: "home_hub_api",
    },
  },
  {
    id: "run",
    title: "Run your own.",
    lead: "One container image, on PostgreSQL.",
    copy: (
      <>
        Start <code>ghcr.io/cacheplane/b4hub</code> with Docker Compose, and Caddy for TLS if you
        want it. Or install the Helm chart on Kubernetes 1.29 or newer, with your own PostgreSQL 17.
        Neither turns on notifications or Project sync.
      </>
    ),
    detail: (
      <>
        Sign-up is closed by default: you add each user and give out one-time enrollment codes. The
        Mac joins with <code>agent-workspace hub join &lt;url&gt;</code>, the iPhone with “Use an
        enrollment code”. Both need your hub on https.
      </>
    ),
    link: HUB_SETUPS.map(({ guide }) => guide),
  },
  {
    id: "cloud",
    title: "Cloud.",
    copy: "The app signs in to the hub B4 hosts by default, free. A managed cloud plan for teams is coming.",
  },
]

export const runtimes = [
  {
    name: "Codex",
    copy: "Uses the Codex you have installed and its sign-in.",
    href: "/docs/app/codex",
    action: "Connect Codex",
  },
  {
    name: "Claude Code",
    copy: "Runs through the Claude command line on your Mac.",
    href: "/docs/app/claude-code",
    action: "Connect Claude Code",
  },
  {
    name: "Your own B4 agents",
    copy: "Attach a project folder and start its server.",
    href: "/docs/app/b4-agents",
    action: "Connect a B4 agent",
  },
] as const

export const questions: readonly {
  readonly question: string
  readonly answer: readonly string[]
}[] = [
  {
    question: "Where do my agents run?",
    answer: [
      "On your Mac. Agent Workspace starts Codex, Claude Code and your B4 project servers there, so the Mac has to be awake. You can also connect a B4 server that runs somewhere else over HTTPS.",
    ],
  },
  {
    question: "What leaves my Mac?",
    answer: [
      "Your agents send requests to their model providers, as they do in a terminal. Conversations in the app sync to the hub so your devices can show them.",
      "Project files are only copied to the hub if you start Project sync for that folder. A conversation can still include file contents or command output.",
    ],
  },
  {
    question: "What is the account for?",
    answer: [
      "It connects your devices and holds your conversations and project backups. You sign in with a passkey or your Apple ID. It is separate from your Codex and Claude logins, which stay with those tools.",
    ],
  },
  {
    question: "Which agents work with it?",
    answer: [
      "Codex, Claude Code, and agents built with B4. You need at least one of them set up. If you already use Codex or Claude Code, you do not need to build a B4 agent.",
    ],
  },
  {
    question: "What does Project sync copy?",
    answer: [
      "Your src, test and tests folders, AGENTS.md, b4.config.ts, tsconfig.json, package.json and package-lock.json. From those folders it takes TypeScript, JavaScript, JSON, Markdown and text files. Anything else is left out, so a restored copy can be missing your README or images.",
      "Your .env files, installed packages and the agent’s runtime workspace stay on the Mac. Check your source for secrets before you start.",
    ],
  },
  {
    question: "Which projects can I sync?",
    answer: [
      "Standalone B4 projects that use npm and list @langchain/langgraph-sdk in their dependencies. A new project from npm create b4-app does not list it yet, so add it first.",
      "Another package manager’s lock file, npm workspaces, overrides, install scripts and a middleware file are not supported yet.",
      "You can sync up to 8 folders. Each can hold up to 1,000 files, 2 MiB per file and 8 MiB in total. One Mac saves each project. Another Mac on the same account can restore a copy.",
    ],
  },
  {
    question: "Is there an iPhone app?",
    answer: [
      "Yes. It is on the App Store, for iOS 26 or later. It shows your threads and sends your answers to the Mac. The agents still run on the Mac.",
    ],
  },
]
