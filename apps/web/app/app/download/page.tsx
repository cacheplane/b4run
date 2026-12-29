import { headers } from "next/headers"
import { AppWindow } from "../../components/home/AppWindow"
import { Button } from "../../components/ui/Button"
import { flavourForHost, hostFromHeaders } from "../../lib/app-host"
import { appMetadata } from "../metadata"
import styles from "./download.module.css"
import { Homebrew } from "./Homebrew"

export const metadata = appMetadata({
  path: "/app/download",
  title: "Download Agent Workspace",
  description:
    "Run Codex, Claude Code and your own B4 agents in one Mac app. Apple silicon, macOS 26 or later.",
})

// `latest/download` needs a fixed asset name; the release uploads this alias
// beside the versioned zip.
const LATEST_ZIP =
  "https://github.com/cacheplane/b4app/releases/latest/download/Agent-Workspace.zip"
const RELEASES = "https://github.com/cacheplane/b4app/releases"

export default async function Page() {
  const flavour = flavourForHost(hostFromHeaders(await headers())) ?? "prod"
  const beta = flavour === "beta"
  return (
    <main id="content" tabIndex={-1} data-signal-surface="download">
      <section data-ui="section" aria-labelledby="download-title">
        <div data-ui="container">
          <div className={styles.hero}>
            <div>
              <h1 id="download-title">
                Download <span>Agent Workspace</span>
              </h1>
              <p className={styles.lede}>
                Run Codex, Claude Code, and your own B4 agents side by side in one Mac app.
              </p>
              {beta ? (
                <>
                  <Button
                    href={RELEASES}
                    variant="accent"
                    data-cta-id="download_beta_releases"
                    data-no-arrow
                  >
                    Beta releases on GitHub
                  </Button>
                  <p className={styles.note}>
                    Beta builds are published as pre-releases. Pick the newest one on the releases
                    page.
                  </p>
                </>
              ) : (
                <>
                  <Button
                    href={LATEST_ZIP}
                    variant="accent"
                    data-cta-id="download_mac_zip"
                    data-no-arrow
                  >
                    Download for Mac (.zip)
                  </Button>
                  <p className={styles.note}>Apple silicon. macOS 26 or later.</p>
                  <p className={styles.note}>
                    The app is notarized by Apple. Unzip it and move Agent Workspace to your
                    Applications folder.
                  </p>
                </>
              )}
            </div>
            {beta ? null : <Homebrew />}
          </div>
        </div>
      </section>
      <section
        data-ui="section"
        className={styles.windowSection}
        aria-label="The Agent Workspace window"
      >
        <div data-ui="container">
          <AppWindow />
        </div>
      </section>
      <section data-ui="section" aria-labelledby="needs-title">
        <div data-ui="container">
          <div data-ui="section-heading">
            <h2 id="needs-title">What you need</h2>
          </div>
          <dl data-ui="rows" className={styles.needs}>
            <div>
              <dt>A Mac</dt>
              <dd>Apple silicon, running macOS 26 or later.</dd>
            </div>
            <div>
              <dt>An account</dt>
              <dd>
                Continue with a passkey or your Apple ID. Either one creates your account the first
                time you open the app.
              </dd>
            </div>
            <div>
              <dt>An agent</dt>
              <dd>
                <a href="/docs/app/codex">Codex</a> or{" "}
                <a href="/docs/app/claude-code">Claude Code</a>, installed and signed in on your
                Mac, or{"\u00a0"}a{"\u00a0"}
                <a href="/docs/app/b4-agents">B4 project</a>.
              </dd>
            </div>
            <div>
              <dt>Your iPhone</dt>
              <dd>
                The iPhone app is coming soon. See <a href="/app/help/iphone">help for iPhone</a>.
              </dd>
            </div>
          </dl>
          <div className={styles.links}>
            <a data-ui="text-link" href="/docs/app/install">
              Install and sign in
            </a>
            <a data-ui="text-link" href="/docs/app/first-conversation">
              Your first conversation
            </a>
            <a data-ui="text-link" href="/docs/app">
              Read the app guides
            </a>
          </div>
        </div>
      </section>
    </main>
  )
}
