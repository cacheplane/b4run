import { Fragment, type ReactNode } from "react"
import { CopyPromptButton } from "../CopyPromptButton"
import { CodeFixturePanel } from "../framework/CodeFixturePanel"
import { SiteLink } from "../ui/SiteLink"
import styles from "./app-landing.module.css"
import { FIRST_REQUEST, HOMEBREW } from "./copy"
import { DownloadButton } from "./DownloadButton"

function Step({
  number,
  title,
  children,
}: {
  readonly number: number
  readonly title: string
  readonly children: ReactNode
}) {
  return (
    <li>
      <h3>
        <span data-step-number aria-hidden="true">
          {number}
        </span>
        {title}
      </h3>
      {children}
    </li>
  )
}

/** From nothing to a first answer. Every step is one of content/docs/app's. */
export function AppQuickStart({ beta = false }: { readonly beta?: boolean }) {
  return (
    <section data-ui="section" aria-labelledby="quick-start-title">
      <div data-ui="container">
        <div data-ui="section-heading">
          <h2 id="quick-start-title">Set up in four steps.</h2>
          <p>
            You need a Mac with Apple silicon and macOS 26 or later, and Codex, Claude Code or a B4
            project.
          </p>
        </div>
        <div className={styles.start}>
          <ol className={styles.steps}>
            <Step number={1} title="Download the app">
              <p>
                {beta
                  ? "Beta builds are published as pre-releases. Pick the newest one on the releases page, unzip it and move it to your Applications folder."
                  : "The app is notarized by Apple. Unzip it, move Agent Workspace to your Applications folder and launch it."}
              </p>
              <DownloadButton beta={beta} ctaId="app_quickstart_download" />
            </Step>
            <Step number={2} title="Sign in">
              <p>
                Continue with a passkey or your Apple ID. The first time, either one creates your
                app account, separate from your Codex and Claude Code logins.
              </p>
              <SiteLink
                href="/docs/app/install#sign-in-to-the-app"
                data-ui="text-link"
                data-cta-id="app_quickstart_sign_in"
              >
                About signing in
              </SiteLink>
            </Step>
            <Step number={3} title="Connect an agent">
              <p>
                Open Settings, then Connections, and add Codex or Claude Code. The app uses the one
                installed and signed in on your Mac. A B4 project works too.
              </p>
              <div className={styles.links}>
                <SiteLink
                  href="/docs/app/codex"
                  data-ui="text-link"
                  data-cta-id="app_quickstart_codex"
                >
                  Connect Codex
                </SiteLink>
                <SiteLink
                  href="/docs/app/claude-code"
                  data-ui="text-link"
                  data-cta-id="app_quickstart_claude_code"
                >
                  Connect Claude Code
                </SiteLink>
                <SiteLink
                  href="/docs/app/b4-agents"
                  data-ui="text-link"
                  data-cta-id="app_quickstart_b4"
                >
                  Connect a B4 agent
                </SiteLink>
              </div>
            </Step>
            <Step number={4} title="Send a first request">
              <p>Choose a project folder, and start with a request that only reads.</p>
              <blockquote>{FIRST_REQUEST}</blockquote>
              <div className={styles.links}>
                <CopyPromptButton
                  prompt={FIRST_REQUEST}
                  label="Copy the request"
                  variant="page"
                  ctaId="app_copy_request"
                />
                <SiteLink
                  href="/docs/app/first-conversation"
                  data-ui="text-link"
                  data-cta-id="app_quickstart_first_conversation"
                >
                  Your first conversation
                </SiteLink>
              </div>
            </Step>
          </ol>
          {beta ? null : (
            <div className={styles.brew}>
              <h3>Or install it with Homebrew</h3>
              <p>
                In place of the download. The second line trusts this one cask. Skip it if your
                version does not have <code>brew trust</code>.
              </p>
              <CodeFixturePanel
                title="Terminal"
                label="Homebrew commands"
                language="bash"
                copyText={HOMEBREW}
                installSurface="app"
                wrapped="phone"
              >
                <code>
                  {HOMEBREW.split("\n").map((line, index) => (
                    <Fragment key={line}>
                      {index > 0 ? "\n" : null}
                      <span data-line="">{line}</span>
                    </Fragment>
                  ))}
                </code>
              </CodeFixturePanel>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
