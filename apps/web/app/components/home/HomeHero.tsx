import { ClipFilm } from "../framework/ClipFilm"
import landing from "../framework/framework.module.css"
import { Button } from "../ui/Button"
import { SiteLink } from "../ui/SiteLink"
import { APP_REPOSITORY_URL, HERO_FILM, REQUIREMENT } from "./copy"
import styles from "./home.module.css"
import { clipPath } from "./media"

/** What the app is. The film stands beside it, and until there is one the words have the row. */
export function HomeHero({ filmReady }: { readonly filmReady: boolean }) {
  return (
    <section data-ui="section" className={landing.hero} aria-labelledby="home-title">
      <div data-ui="container" className={filmReady ? landing.heroGrid : styles.bare}>
        <div className={landing.heroCopy}>
          <h1 id="home-title">One Mac app for all your agents.</h1>
          <p className={landing.lede}>
            Dropbox for agents. Follow Codex, Claude Code and your B4 agents in one window, and
            answer the ones waiting on you.
          </p>
          <div className={landing.actions}>
            <Button href="/app/download" variant="accent" data-cta-id="home_download">
              Download for Mac
            </Button>
            <SiteLink href="/docs/app" data-ui="text-link" data-cta-id="home_app_docs">
              Read the docs
            </SiteLink>
          </div>
        </div>
        {filmReady ? (
          <ClipFilm name="hero" alt={HERO_FILM} file={clipPath("hero")} surface="home" />
        ) : null}
        <div className={landing.heroMeta}>
          <p className={landing.proof}>
            <span>Free to download</span>
            <SiteLink href={APP_REPOSITORY_URL} data-cta-id="home_source">
              Source on GitHub
            </SiteLink>
            <span>{REQUIREMENT}</span>
          </p>
        </div>
      </div>
    </section>
  )
}
