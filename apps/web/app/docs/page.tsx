import type { Metadata } from "next"
import Link from "next/link"
import { Icon } from "../components/ui/Icon"
import { JsonLd } from "../seo/JsonLd"
import { DOCS_HOME_SEO_PAGE } from "../seo/registry"
import { toMetadata } from "../seo/resolve"
import { breadcrumbJsonLd, webPageJsonLd } from "../seo/structured-data"
import styles from "./docs-home.module.css"

const page = DOCS_HOME_SEO_PAGE
export const metadata: Metadata = toMetadata(page)

interface QuickLink {
  readonly href: string
  readonly title: string
  readonly summary: string
}

const APP_LINKS: readonly QuickLink[] = [
  {
    href: "/docs/app/install",
    title: "Install and sign in",
    summary: "Download the Mac app and create your account.",
  },
  {
    href: "/docs/app/codex",
    title: "Connect Codex",
    summary: "Use the Codex login already on your Mac.",
  },
  {
    href: "/docs/app/claude-code",
    title: "Connect Claude Code",
    summary: "Use the Claude Code login already on your Mac.",
  },
  {
    href: "/docs/app/first-conversation",
    title: "Your first conversation",
    summary: "Send a message, follow the work and answer an approval.",
  },
]

const FRAMEWORK_LINKS: readonly QuickLink[] = [
  {
    href: "/docs/mental-model",
    title: "Mental model",
    summary: "How folders and files become an agent.",
  },
  {
    href: "/docs/tools",
    title: "Tools",
    summary: "Write a TypeScript function the agent can call.",
  },
  {
    href: "/docs/testing-overview",
    title: "Testing",
    summary: "Run agents offline and check what they do.",
  },
  {
    href: "/docs/api",
    title: "API reference",
    summary: "Every package and what it exports.",
  },
]

function QuickLinks({
  id,
  heading,
  links,
}: {
  readonly id: string
  readonly heading: string
  readonly links: readonly QuickLink[]
}) {
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="mb-4 text-h2">
        {heading}
      </h2>
      <ul data-ui="rows" className={styles.links}>
        {links.map((link) => (
          <li key={link.href}>
            <Link href={link.href} data-link-card>
              <strong>{link.title}</strong>
              <Icon name="arrowRight" />
              <span data-card-note>{link.summary}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

export default function DocsHome() {
  return (
    <div data-docs-landing className={styles.home}>
      <JsonLd data={webPageJsonLd(page)} />
      <JsonLd data={breadcrumbJsonLd(page)} />
      <header className={styles.intro}>
        <h1 className="text-h1">Use the app, or build your own agent.</h1>
        <p className="text-lede">
          Agent Workspace puts the agents on your Mac in one place. B4 is the TypeScript framework
          for building new ones.
        </p>
      </header>

      <div className={styles.pair}>
        <section data-ui="panel" data-size="half" data-tone="tint" className={styles.audience}>
          <h2 className="text-h2">Use the app</h2>
          <p>
            Run Codex, Claude Code and your own B4 agents side by side, and see which one needs you.
          </p>
          <Link href="/docs/app" data-ui="button">
            Read the app guides
          </Link>
        </section>
        <section data-ui="panel" data-size="half" className={styles.audience}>
          <h2 className="text-h2">Build with B4</h2>
          <p>
            Write an agent as a folder of TypeScript files. Test it offline, then deploy it to a
            server you choose.
          </p>
          <Link href="/docs/getting-started" data-ui="button" data-variant="secondary">
            Build your first agent
          </Link>
        </section>
      </div>

      <div className={styles.pair}>
        <QuickLinks id="app-guides" heading="App guides" links={APP_LINKS} />
        <QuickLinks id="framework-guides" heading="Framework guides" links={FRAMEWORK_LINKS} />
      </div>
    </div>
  )
}
