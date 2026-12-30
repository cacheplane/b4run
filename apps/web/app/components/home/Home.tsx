import Image from "next/image"
import { Fragment, type ReactNode } from "react"
import { formatPostDate } from "../blog/post-format"
import { getAllPosts } from "../blog/post-index"
import { CodePanel } from "../homepage/CodePanel"
import { scaffoldTree } from "../homepage/scaffold-tree"
import { prepareTourCode } from "../homepage/tour/tour-sources"
import { TOUR_ROOT, tourStops } from "../homepage/tour/tour-stops"
import { AppStore } from "../phone/AppStore"
import { PhoneFrame } from "../phone/PhoneFrame"
import { Button } from "../ui/Button"
import { CopyCommand } from "../ui/CopyCommand"
import { SiteLink } from "../ui/SiteLink"
import { AppDisplay } from "./AppDisplay"
import { HistoryVisual, PreviewVisual } from "./CapabilityVisuals"
import { Chapter, ChapterCard, ChapterCards } from "./Chapter"
import { ARTICLE_COUNT, capabilities, folders, questions, reasons, runtimes, why } from "./copy"
import { filmSource } from "./film-source"
import { HomebrewInstall } from "./HomebrewInstall"
import { HomeFilm } from "./HomeFilm"
import { HubChapter } from "./HubChapter"
import styles from "./home.module.css"
import { IphoneChapter } from "./IphoneChapter"
import { MacChapter } from "./MacChapter"
import { SyncDemo } from "./SyncDemo"

const visuals: Record<(typeof capabilities)[number]["id"], ReactNode> = {
  synced: <SyncDemo />,
  versioned: <HistoryVisual />,
  previewed: <PreviewVisual />,
}

const PARTS: Record<(typeof tourStops)[number]["id"], string> = {
  index: "the agent",
  greet: "tools",
  plan: "planning",
  memory: "memory",
  skill: "skills",
  subagent: "subagents",
  eval: "evals",
}

const REQUIREMENT = "Apple silicon, macOS 26 or later."

function Hero() {
  return (
    <section data-ui="section" className={styles.hero} aria-labelledby="home-title">
      <div data-ui="container">
        <div className={styles.pitch}>
          <h1 id="home-title">Dropbox for agents.</h1>
          <dl className={styles.integrations}>
            <div className={styles.agents}>
              <dt>Run in parallel</dt>
              <dd>
                <Image src="/integrations/claude-color.svg" width={30} height={30} alt="" />
                Claude Code
              </dd>
              <dd>
                <Image src="/integrations/codex-color.svg" width={30} height={30} alt="" />
                Codex
              </dd>
              <dd>
                <Image
                  className={styles.custom}
                  src="/brand/b4-icon-black.svg"
                  width={30}
                  height={30}
                  alt=""
                />
                Custom agents
              </dd>
            </div>
            <div className={styles.buildWith}>
              <dt>Build with</dt>
              <dd>
                <Image src="/integrations/langchain.svg" width={30} height={30} alt="" />
                LangChain
              </dd>
            </div>
            <div className={styles.deploy}>
              <dt>Deploy to</dt>
              <dd>
                <Image src="/integrations/langsmith.svg" width={30} height={30} alt="" />
                LangSmith
              </dd>
            </div>
          </dl>
        </div>
        <div className={styles.actions}>
          <Button href="/app" variant="accent" data-cta-id="home_download">
            Download for Mac
          </Button>
          <HomebrewInstall />
        </div>
        <p className={styles.requirement}>{REQUIREMENT}</p>
      </div>
    </section>
  )
}

/** Why, as a grid of claims: the two the owner leads with drawn large over the real app. */
function Why() {
  return (
    <section data-ui="section" aria-labelledby="why-title">
      <div data-ui="container">
        <div data-ui="section-heading" data-align="center" className={styles.centred}>
          <h2 id="why-title">{why.title}</h2>
        </div>
        <ul className={styles.why}>
          {reasons.map(({ id, title, copy, href }) => (
            <li key={id} data-tile={id}>
              <a href={href}>
                <div className={styles.whyCopy}>
                  <h3>{title}</h3>
                  <p>{copy}</p>
                </div>
                {id === "together" ? (
                  <span className={styles.whyWindow} aria-hidden="true">
                    <Image
                      src="/media/app/mac-clip-together.png"
                      width={1600}
                      height={1000}
                      sizes="(min-width: 48rem) 720px, 100vw"
                      alt=""
                    />
                  </span>
                ) : null}
                {id === "anywhere" ? (
                  <span className={styles.whyPhone} aria-hidden="true">
                    <PhoneFrame>
                      <Image
                        src="/media/app/iphone-clip-answer.png"
                        width={600}
                        height={1304}
                        sizes="180px"
                        alt=""
                      />
                    </PhoneFrame>
                  </span>
                ) : null}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

function FolderChapter() {
  return (
    <Chapter id="capabilities" {...folders}>
      <HomeFilm {...filmSource()} />
      <ChapterCards>
        {capabilities.map(({ id, ...capability }) => (
          <ChapterCard key={id} id={`capability-${id}`} {...capability}>
            {visuals[id]}
          </ChapterCard>
        ))}
      </ChapterCards>
    </Chapter>
  )
}

function BringYourAgents() {
  return (
    <section data-ui="section" aria-labelledby="agents-title">
      <div data-ui="container" className={styles.split}>
        <div data-ui="section-heading">
          <h2 id="agents-title">Bring the agents you use.</h2>
          <p>They run on your Mac, with the logins you already have.</p>
        </div>
        <ul data-ui="rows" className={styles.runtimes}>
          {runtimes.map(({ name, copy, href, action }) => (
            <li key={name}>
              <div>
                <h3>{name}</h3>
                <p>{copy}</p>
              </div>
              <SiteLink href={href} data-ui="text-link">
                {action}
              </SiteLink>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

async function BuildYourOwn() {
  const code = await prepareTourCode()
  return (
    <section data-ui="section" aria-labelledby="build-title">
      <div data-ui="container">
        <div data-ui="panel" data-tone="tint" className={styles.build}>
          <div data-ui="section-heading" className={styles.buildHeading}>
            <h2 id="build-title">An agent is a folder.</h2>
            <p>
              Build your own with B4, a TypeScript framework. Each part, from tools to evals, is a
              file you add.
            </p>
          </div>
          <div className={styles.buildActions}>
            <CopyCommand command={scaffoldTree.command} surface="home" />
            <SiteLink href="/framework" data-ui="text-link" data-cta-id="home_framework">
              Explore the framework
            </SiteLink>
          </div>
          <div className={styles.folder}>
            <p>{TOUR_ROOT}</p>
            <ul>
              {tourStops.map(({ id, file }) => (
                <li key={id}>
                  <code>
                    {file.split(/(?<=\/)/).map((part) => (
                      <Fragment key={part}>
                        {part}
                        <wbr />
                      </Fragment>
                    ))}
                  </code>
                  <span>{PARTS[id]}</span>
                </li>
              ))}
            </ul>
          </div>
          <CodePanel code={code.index} />
        </div>
      </div>
    </section>
  )
}

function HowItWorks() {
  return (
    <section data-ui="section" aria-labelledby="how-title">
      <div data-ui="container">
        <div data-ui="section-heading" data-align="center" className={styles.centred}>
          <h2 id="how-title">Your Mac does the work.</h2>
          <p>Keep it awake and your agents keep running, even with the window closed.</p>
        </div>
        <ol className={styles.how}>
          <li>
            <div className={styles.art}>
              <svg viewBox="0 0 128 88" aria-hidden="true">
                <rect x="12" y="8" width="104" height="68" rx="8" />
                <path d="M44 8v68M4 84h120" />
                <path d="M20 24h16M20 34h12M20 44h14M54 24h34M54 34h50M54 44h42" data-soft="" />
                <rect x="54" y="56" width="50" height="10" rx="5" data-fill="" />
              </svg>
            </div>
            <h3>Your Mac runs the agents</h3>
            <p>Codex, Claude Code and your B4 agents work in your folders.</p>
          </li>
          <li>
            <div className={styles.art}>
              <svg viewBox="0 0 128 88" aria-hidden="true">
                <rect x="20" y="10" width="88" height="20" rx="6" />
                <rect x="20" y="34" width="88" height="20" rx="6" />
                <rect x="20" y="58" width="88" height="20" rx="6" />
                <path d="M46 20h40M46 44h50M46 68h34" data-soft="" />
                <circle cx="33" cy="20" r="4" data-fill="" />
                <circle cx="33" cy="44" r="4" data-fill="" />
                <circle cx="33" cy="68" r="4" data-fill="" />
              </svg>
            </div>
            <h3>The hub stores and relays</h3>
            <p>It keeps conversations and project snapshots. It never runs an agent.</p>
          </li>
          <li>
            <div className={styles.art}>
              <svg viewBox="0 0 128 88" aria-hidden="true">
                <rect x="42" y="4" width="44" height="80" rx="10" />
                <path d="M52 20h24M52 30h18" data-soft="" />
                <rect x="50" y="40" width="28" height="22" rx="5" />
                <rect x="54" y="52" width="14" height="6" rx="3" data-fill="" />
                <path d="M58 76h12" data-soft="" />
              </svg>
            </div>
            <h3>Your phone shows and answers</h3>
            <p>
              An iPhone app, on the <AppStore />, to read threads and send your answers.
            </p>
          </li>
        </ol>
      </div>
    </section>
  )
}

function Questions() {
  return (
    <section data-ui="section" aria-labelledby="questions-title">
      <div data-ui="container" className={styles.split}>
        <div data-ui="section-heading">
          <h2 id="questions-title">Good to know.</h2>
          <p>Where things run, what is copied and what is not.</p>
        </div>
        <div className={styles.questions}>
          {questions.map(({ question, answer }) => (
            <details key={question}>
              <summary>{question}</summary>
              <div>
                {answer.map((paragraph) => (
                  <p key={paragraph}>{paragraph}</p>
                ))}
              </div>
            </details>
          ))}
        </div>
      </div>
    </section>
  )
}

function RecentArticles() {
  return (
    <section data-ui="section" aria-labelledby="articles-title">
      <div data-ui="container" className={styles.split}>
        <div data-ui="section-heading">
          <h2 id="articles-title">Notes from building it.</h2>
          <SiteLink href="/blog" data-ui="text-link">
            All articles
          </SiteLink>
        </div>
        <ul data-ui="rows" className={styles.articles}>
          {getAllPosts()
            .slice(0, ARTICLE_COUNT)
            .map((post) => (
              <li key={post.slug}>
                <h3>
                  <SiteLink href={`/blog/${encodeURIComponent(post.slug)}`}>{post.title}</SiteLink>
                </h3>
                <p>{post.description}</p>
                <time dateTime={post.date}>{formatPostDate(post.date)}</time>
              </li>
            ))}
        </ul>
      </div>
    </section>
  )
}

function Closing() {
  return (
    <section data-ui="section" aria-labelledby="download-title">
      <div data-ui="container">
        <div data-ui="panel" data-tone="tint" className={styles.closing}>
          <div>
            <h2 id="download-title" className="text-section">
              Put your agents in one place.
            </h2>
            <p>{REQUIREMENT}</p>
          </div>
          <div className={styles.actions}>
            <Button href="/app" variant="accent" data-cta-id="home_download_closing">
              Download for Mac
            </Button>
            <SiteLink href="/docs/app" data-ui="text-link" data-cta-id="home_app_docs_closing">
              Read the docs
            </SiteLink>
          </div>
        </div>
      </div>
    </section>
  )
}

export async function Home() {
  return (
    <main id="content" tabIndex={-1} data-signal-surface="home">
      <Hero />
      <section
        data-ui="section"
        className={styles.windowSection}
        aria-label="The Agent Workspace app"
      >
        <div data-ui="container">
          <AppDisplay />
          <p className={styles.hubNote}>Self-host your hub · MIT-licensed framework</p>
        </div>
      </section>
      <Why />
      <MacChapter />
      <IphoneChapter />
      <HubChapter />
      <FolderChapter />
      <BringYourAgents />
      {await BuildYourOwn()}
      <HowItWorks />
      <Questions />
      <RecentArticles />
      <Closing />
    </main>
  )
}
