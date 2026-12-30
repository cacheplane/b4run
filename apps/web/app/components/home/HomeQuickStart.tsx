import { Fragment, type ReactNode } from "react"
import { CopyPromptButton } from "../CopyPromptButton"
import { CodeFixturePanel } from "../framework/CodeFixturePanel"
import { Button } from "../ui/Button"
import { SiteLink } from "../ui/SiteLink"
import { FIRST_REQUEST, HOMEBREW } from "./copy"
import styles from "./home.module.css"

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
export function HomeQuickStart() {
  return (
    <section data-ui="section" aria-labelledby="quick-start-title">
      <div data-ui="container">
        <div data-ui="section-heading">
          <h2 id="quick-start-title">Set up in four steps.</h2>
          <p>You need a Mac with Apple silicon and macOS 26 or later, and Codex or Claude Code.</p>
        </div>
        <div className={styles.start}>
          <ol className={styles.steps}>
            <Step number={1} title="Download the app">
              <p>
                Open the archive, move Agent Workspace to your Applications folder and launch it.
              </p>
              <Button href="/app/download" variant="accent" data-cta-id="home_quickstart_download">
                Download for Mac
              </Button>
            </Step>
            <Step number={2} title="Sign in">
              <p>
                Continue with a passkey or with Apple. This is your app account, separate from your
                Codex and Claude Code logins.
              </p>
              <SiteLink
                href="/docs/app/install#sign-in-to-the-app"
                data-ui="text-link"
                data-cta-id="home_quickstart_sign_in"
              >
                About signing in
              </SiteLink>
            </Step>
            <Step number={3} title="Connect an agent">
              <p>
                Open Settings, then Connections, and add Codex or Claude Code. The app uses the one
                installed on your Mac.
              </p>
              <div className={styles.links}>
                <SiteLink
                  href="/docs/app/codex"
                  data-ui="text-link"
                  data-cta-id="home_quickstart_codex"
                >
                  Connect Codex
                </SiteLink>
                <SiteLink
                  href="/docs/app/claude-code"
                  data-ui="text-link"
                  data-cta-id="home_quickstart_claude_code"
                >
                  Connect Claude Code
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
                  ctaId="home_copy_request"
                />
                <SiteLink
                  href="/docs/app/first-conversation"
                  data-ui="text-link"
                  data-cta-id="home_quickstart_first_conversation"
                >
                  Your first conversation
                </SiteLink>
              </div>
            </Step>
          </ol>
          <div className={styles.brew}>
            <h3>Or install it with Homebrew</h3>
            <p>
              In place of the download. Skip the second line if your version does not have{" "}
              <code>brew trust</code>.
            </p>
            <CodeFixturePanel
              title="Terminal"
              label="Homebrew commands"
              language="bash"
              copyText={HOMEBREW}
              installSurface="home"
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
        </div>
      </div>
    </section>
  )
}
