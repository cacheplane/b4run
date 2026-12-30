/** A mark is `public/logos/<slug>.svg`. Its source is in `public/logos/SOURCES.md`. */
export interface Logo {
  readonly slug: string
  readonly name: string
  /** The page that documents the integration, at its section where it has one. */
  readonly href: string
  /** Shown in the file's own colors. Without it, the mark is drawn in ink. */
  readonly asSupplied?: true
  /** The name alone, where a placeholder would read as a real mark. */
  readonly nameOnly?: true
  /** The mark's box in pixels, 20 unless its drawing leaves room above and below. */
  readonly size?: number
}

export interface LogoRow {
  readonly label: string
  readonly note?: string
  readonly items: readonly Logo[]
}

const AGENT_PROTOCOL: Logo = {
  slug: "agent-protocol",
  name: "Agent Protocol",
  href: "/docs/dev-server/agent-protocol",
}
const AG_UI: Logo = { slug: "ag-ui", name: "AG-UI", href: "/docs/ag-ui" }
const LANGSMITH: Logo = {
  slug: "langsmith",
  name: "LangSmith",
  href: "/docs/deployment/langsmith",
}

export const HERO_LINKS: readonly Logo[] = [
  {
    slug: "langgraph",
    name: "LangGraph",
    size: 24,
    href: "/docs/mental-model#where-b4run-ends-and-langgraph-begins",
  },
  { ...AGENT_PROTOCOL, nameOnly: true },
  AG_UI,
  LANGSMITH,
]

const MODEL_PROVIDERS = "/docs/agents#model-providers"
const WEB_CLIENTS = "/docs/ag-ui#consuming-it-from-a-web-ui"

export const LOGO_ROWS: readonly LogoRow[] = [
  {
    // The built-in providers in packages/langchain/src/chat-model-factory.ts.
    label: "Models",
    note: "OpenAI is included. The others are optional packages you install.",
    items: [
      { slug: "openai", name: "OpenAI", href: MODEL_PROVIDERS },
      { slug: "anthropic", name: "Anthropic", href: MODEL_PROVIDERS },
      { slug: "google", name: "Google", href: MODEL_PROVIDERS },
      { slug: "mistral", name: "Mistral", href: MODEL_PROVIDERS },
      { slug: "groq", name: "Groq", href: MODEL_PROVIDERS },
      { slug: "xai", name: "xAI", href: MODEL_PROVIDERS },
      { slug: "ollama", name: "Ollama", href: MODEL_PROVIDERS },
      { slug: "openrouter", name: "OpenRouter", size: 22, href: MODEL_PROVIDERS },
    ],
  },
  {
    label: "Clients",
    items: [
      AGENT_PROTOCOL,
      AG_UI,
      { slug: "copilotkit", name: "CopilotKit", href: WEB_CLIENTS },
      { slug: "react", name: "React", href: WEB_CLIENTS },
      { slug: "angular", name: "Angular", href: "/docs/ag-ui#an-angular-client" },
      {
        slug: "agent-workspace",
        name: "Agent Workspace",
        href: "/docs/app/b4-agents#connect-an-existing-server",
        asSupplied: true,
      },
    ],
  },
  {
    label: "Storage",
    items: [
      { slug: "sqlite", name: "SQLite", href: "/docs/persistence" },
      {
        slug: "postgres",
        name: "Postgres",
        href: "/docs/persistence#choose-local-or-shared-stores",
      },
      {
        slug: "pgvector",
        name: "pgvector",
        href: "/docs/memory/retrieval#postgres-backend-pgvector",
      },
    ],
  },
  {
    label: "Runs on",
    items: [
      LANGSMITH,
      { slug: "node", name: "Node", href: "/docs/deployment/node" },
      { slug: "hono", name: "Hono", href: "/docs/deployment/edge" },
      { slug: "vercel", name: "Vercel", href: "/docs/deployment/vercel" },
      {
        slug: "docker",
        name: "Docker",
        size: 24,
        href: "/docs/deployment/node#use-the-generated-dockerfile",
      },
      { slug: "kubernetes", name: "Kubernetes", href: "/docs/deployment/kubernetes" },
    ],
  },
]

/** The click id of a logo in the hero or the band. Each is listed in `CTA_IDS`. */
export function logoCtaId(place: "hero" | "logo", { slug }: Logo): string {
  return `framework_${place}_${slug.replaceAll("-", "_")}`
}
