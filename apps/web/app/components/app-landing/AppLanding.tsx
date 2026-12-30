import { getAllPosts } from "../blog/post-index"
import { Articles } from "../framework/Articles"
import { ClosingPanel } from "../framework/Closing"
import { currentArticles } from "../framework/current-articles"
import landing from "../framework/framework.module.css"
import { LogoBand } from "../framework/LogoBand"
import type { Logo } from "../framework/logos"
import { OwnershipPanel } from "../framework/Ownership"
import { QuestionList } from "../framework/Questions"
import { filmSource } from "../home/film-source"
import { HomeFilm } from "../home/HomeFilm"
import { AppStore } from "../phone/AppStore"
import { Button } from "../ui/Button"
import { SiteLink } from "../ui/SiteLink"
import { AppCapabilityCard } from "./AppCapabilityCard"
import { AppHero } from "./AppHero"
import { AppQuickStart } from "./AppQuickStart"
import styles from "./app-landing.module.css"
import {
  APP_REPOSITORY_URL,
  capabilities,
  ownership,
  questions,
  REQUIREMENT,
  WORKS_WITH,
} from "./copy"
import { DownloadButton } from "./DownloadButton"
import { clipReady, shotFor } from "./media"

/** The click id of a mark, from the name it is shown with. Each is listed in `CTA_IDS`. */
const markCtaId = ({ name }: Logo) => `app_logo_${name.toLowerCase().replaceAll(" ", "_")}`

function Capabilities() {
  return (
    <section data-ui="section" aria-labelledby="capabilities-title">
      <div data-ui="container">
        <div data-ui="section-heading">
          <h2 id="capabilities-title">Every agent, one window.</h2>
          <p>See what each one is doing, answer the ones that wait and read what they did.</p>
        </div>
        <div className={landing.capabilities}>
          {capabilities.map((capability) => (
            <AppCapabilityCard
              key={capability.id}
              capability={capability}
              filmReady={clipReady(capability.id)}
              shotSize={shotFor(capability.id)}
            />
          ))}
        </div>
      </div>
    </section>
  )
}

function BuildYourOwn() {
  return (
    <section data-ui="section" aria-labelledby="build-title">
      <div data-ui="container">
        <div data-ui="section-heading" className={styles.build}>
          <h2 id="build-title">An agent is a folder.</h2>
          <p>
            Build your own with B4, a TypeScript framework, and run it beside Codex and Claude Code.
          </p>
          <SiteLink href="/framework" data-ui="text-link" data-cta-id="app_framework">
            Explore the framework
          </SiteLink>
        </div>
        <div className={styles.film}>
          <HomeFilm {...filmSource()} />
        </div>
      </div>
    </section>
  )
}

/** On the gap between two places. What happens goes out, and your answers come back. */
function BothWays() {
  return (
    <span className={landing.arrow}>
      <svg data-ui="icon" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4" />
      </svg>
    </span>
  )
}

function HowItWorks() {
  return (
    <section data-ui="section" aria-labelledby="how-title">
      <div data-ui="container">
        <div data-ui="section-heading">
          <h2 id="how-title">Your Mac does the work.</h2>
          <p>Keep it awake and your agents keep running, even with the window closed.</p>
        </div>
        <ol className={`${landing.layers} ${styles.places}`}>
          <li data-own="">
            <svg viewBox="0 0 128 88" aria-hidden="true">
              <rect x="12" y="8" width="104" height="68" rx="8" />
              <path d="M44 8v68M4 84h120" />
              <path d="M20 24h16M20 34h12M20 44h14M54 24h34M54 34h50M54 44h42" data-soft="" />
              <rect x="54" y="56" width="50" height="10" rx="5" data-fill="" />
            </svg>
            <h3>Your Mac runs the agents</h3>
            <p>
              Codex and Claude Code work in your folders. A local B4 agent runs on its own server.
            </p>
          </li>
          <li>
            <BothWays />
            <svg viewBox="0 0 128 88" aria-hidden="true">
              <rect x="20" y="10" width="88" height="20" rx="6" />
              <rect x="20" y="34" width="88" height="20" rx="6" />
              <rect x="20" y="58" width="88" height="20" rx="6" />
              <path d="M46 20h40M46 44h50M46 68h34" data-soft="" />
              <circle cx="33" cy="20" r="4" data-fill="" />
              <circle cx="33" cy="44" r="4" data-fill="" />
              <circle cx="33" cy="68" r="4" data-fill="" />
            </svg>
            <h3>The hub stores and relays</h3>
            <p>It keeps conversations and project snapshots. It never runs an agent.</p>
          </li>
          <li>
            <BothWays />
            <svg viewBox="0 0 128 88" aria-hidden="true">
              <rect x="42" y="4" width="44" height="80" rx="10" />
              <path d="M52 20h24M52 30h18" data-soft="" />
              <rect x="50" y="40" width="28" height="22" rx="5" />
              <rect x="54" y="52" width="14" height="6" rx="3" data-fill="" />
              <path d="M58 76h12" data-soft="" />
            </svg>
            <h3>Your phone shows and answers</h3>
            <p>
              The iPhone app shows your threads and sends your answers to the Mac. It is on the{" "}
              <AppStore />.
            </p>
            <SiteLink href="/app/help/iphone" data-ui="text-link" data-cta-id="app_iphone_help">
              Help for iPhone
            </SiteLink>
          </li>
        </ol>
      </div>
    </section>
  )
}

/** The Agent Workspace landing page (/app). Its layout is /framework's (framework.module.css). */
export function AppLanding({ beta = false }: { readonly beta?: boolean }) {
  return (
    <main id="content" tabIndex={-1} data-signal-surface="app" className={styles.page}>
      <AppHero filmReady={clipReady("hero")} beta={beta} />
      <LogoBand
        title="What Agent Workspace works with"
        rows={WORKS_WITH}
        ctaIdOf={markCtaId}
        className={styles.marks}
      />
      <Capabilities />
      <AppQuickStart beta={beta} />
      <BuildYourOwn />
      <HowItWorks />
      <OwnershipPanel
        title="Know what goes where."
        lead="What stays on your Mac, what syncs, and which account does what."
        points={ownership}
      >
        {/* A plain anchor: Button draws the pill, and ui.css the off-site arrow. */}
        <Button
          href={APP_REPOSITORY_URL}
          variant="secondary"
          target="_blank"
          rel="noopener noreferrer"
          data-cta-id="app_source_github"
        >
          Read the source
          <span className="sr-only"> (opens in a new tab)</span>
        </Button>
        <SiteLink
          href="/docs/app/accounts-and-data"
          data-ui="text-link"
          data-cta-id="app_accounts_and_data"
        >
          Accounts, privacy and sync
        </SiteLink>
      </OwnershipPanel>
      <QuestionList
        title="Good to know."
        lead="What it works with, where it runs and what leaves your Mac."
        all={{ label: "All app guides", href: "/docs/app", ctaId: "app_all_guides" }}
        items={questions}
      />
      <Articles
        posts={currentArticles(getAllPosts(), 3)}
        ctaIds={{ article: "app_article", all: "app_all_articles" }}
      />
      <ClosingPanel title="Put your agents in one place." copy={`${REQUIREMENT}.`}>
        <DownloadButton beta={beta} ctaId="app_download_closing" />
        <SiteLink href="/docs/app" data-ui="text-link" data-cta-id="app_docs_closing">
          Read the docs
        </SiteLink>
      </ClosingPanel>
    </main>
  )
}
