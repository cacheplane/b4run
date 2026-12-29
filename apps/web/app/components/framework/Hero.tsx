import { scaffoldTree } from "../homepage/scaffold-tree"
import { REPOSITORY_URL } from "../site-links"
import { Button } from "../ui/Button"
import { CopyCommand } from "../ui/CopyCommand"
import { SiteLink } from "../ui/SiteLink"
import { ClipFilm } from "./ClipFilm"
import styles from "./framework.module.css"
import { LogoMark } from "./LogoMark"
import { HERO_LINKS, logoCtaId } from "./logos"

export const NPM_URL = "https://www.npmjs.com/package/@b4run/sdk"

const FILM =
  "A support-bot folder opens to show the refundOrder.ts tool. In a terminal, npx b4 dev starts the agent on port 3000. A request to POST /runs/stream asks what it can help with, and the agent answers that it can refund an order."

export function Hero({ version }: { readonly version: string }) {
  return (
    <section data-ui="section" className={styles.hero} aria-labelledby="framework-title">
      <div data-ui="container" className={styles.heroGrid}>
        <div className={styles.heroCopy}>
          <h1 id="framework-title">The TypeScript framework for production agents.</h1>
          <p className={styles.lede}>
            An agent is a folder. B4 runs it on LangGraph.js and serves it over Agent Protocol and
            AG-UI.
          </p>
          <div className={styles.actions}>
            <Button
              href="/docs/getting-started"
              variant="accent"
              data-cta-id="framework_get_started"
            >
              Get started
            </Button>
            <CopyCommand command={scaffoldTree.command} surface="framework" />
          </div>
        </div>
        <ClipFilm name="hero" alt={FILM} />
        <div className={styles.heroMeta}>
          <ul className={styles.heroLinks} aria-label="Works with">
            {HERO_LINKS.map((logo) => (
              <li key={logo.slug}>
                <LogoMark logo={logo} ctaId={logoCtaId("hero", logo)} />
              </li>
            ))}
          </ul>
          <p className={styles.proof}>
            <span>Open source, MIT</span>
            <span>v{version}</span>
            <SiteLink href={REPOSITORY_URL} data-cta-id="framework_github">
              GitHub
            </SiteLink>
            <SiteLink href={NPM_URL} data-cta-id="framework_npm">
              npm
            </SiteLink>
          </p>
        </div>
      </div>
    </section>
  )
}
