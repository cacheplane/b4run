import { UPDATES_FORM_ENABLED } from "../../lib/growth/updates-enabled"
import { CopyCommand } from "../ui/CopyCommand"
import styles from "./blog.module.css"

/** The closing panel. It fills the column it is placed in: the page container
 *  on the index and tag pages, the article column on a post. */
export function BlogCta() {
  return (
    <section
      data-ui="panel"
      className={styles.cta}
      data-signal-surface="blog"
      aria-labelledby="blog-cta-title"
    >
      <h2 id="blog-cta-title">Build your own agent.</h2>
      <p>Scaffold a project and walk through every file it gives you.</p>
      <CopyCommand command="npm create b4-app@latest my-agent" surface="blog" />
      <div className={styles.ctaLinks}>
        <a data-ui="text-link" href="/docs/getting-started" data-cta-id="blog_cta_get_started">
          Read Getting Started
        </a>
        {UPDATES_FORM_ENABLED ? (
          <a data-ui="text-link" href="/updates" data-cta-id="blog_cta_updates">
            Get updates from Brian
          </a>
        ) : null}
      </div>
    </section>
  )
}
