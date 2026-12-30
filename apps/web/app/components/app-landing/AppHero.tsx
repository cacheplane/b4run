import { ClipFilm } from "../framework/ClipFilm"
import landing from "../framework/framework.module.css"
import { SiteLink } from "../ui/SiteLink"
import styles from "./app-landing.module.css"
import { APP_REPOSITORY_URL, HERO_FILM, REQUIREMENT } from "./copy"
import { DownloadButton } from "./DownloadButton"
import { clipPath } from "./media"

/** What the app is. The film stands beside it, and until there is one the words have the row. */
export function AppHero({
  filmReady,
  beta = false,
}: {
  readonly filmReady: boolean
  readonly beta?: boolean
}) {
  return (
    <section data-ui="section" className={landing.hero} aria-labelledby="app-title">
      <div data-ui="container" className={filmReady ? landing.heroGrid : styles.bare}>
        <div className={landing.heroCopy}>
          <h1 id="app-title">One Mac app for all your agents.</h1>
          <p className={landing.lede}>
            Dropbox for agents. Follow Codex, Claude Code and your B4 agents in one window, and
            answer the ones waiting on you.
          </p>
          <div className={landing.actions}>
            <DownloadButton beta={beta} />
            <SiteLink href="/docs/app" data-ui="text-link" data-cta-id="app_docs">
              Read the docs
            </SiteLink>
          </div>
        </div>
        {filmReady ? (
          <ClipFilm name="hero" alt={HERO_FILM} file={clipPath("hero")} surface="app" />
        ) : null}
        <div className={landing.heroMeta}>
          <p className={landing.proof}>
            <span>Free to download</span>
            <SiteLink href={APP_REPOSITORY_URL} data-cta-id="app_source">
              Source on GitHub
            </SiteLink>
            <span>{REQUIREMENT}</span>
          </p>
        </div>
      </div>
    </section>
  )
}
