/* Home page copy. Claims follow the b4app source; keep its limits and words in
   step. A .tsx file so the lastmod script counts it as home page content. */

export const ARTICLE_COUNT = 3

interface Capability {
  readonly id: string
  readonly title: string
  readonly lead: string
  readonly copy: string
  readonly link?: { readonly href: string; readonly label: string }
}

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
  {
    id: "attended",
    title: "Attended.",
    lead: "See which agents need you.",
    copy: "The sidebar counts the threads that are waiting, working and finished. Approve a command from its card, without opening the thread.",
    link: {
      href: "/docs/app/first-conversation#respond-when-the-agent-needs-you",
      label: "How to answer an agent",
    },
  },
  {
    id: "everywhere",
    title: "Everywhere.",
    lead: "On your Mac today. On your iPhone soon.",
    copy: "Conversations follow your account. The iPhone app is coming soon, so you can read a thread and answer it away from your desk.",
    link: {
      href: "/docs/app/iphone",
      label: "About the iPhone app",
    },
  },
] as const satisfies readonly Capability[] as readonly (Capability & {
  readonly id: "synced" | "versioned" | "previewed" | "attended" | "everywhere"
})[]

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
      "It is coming soon, for iOS 26 or later. It will show your threads and send your answers to the Mac. The agents still run on the Mac.",
    ],
  },
]
