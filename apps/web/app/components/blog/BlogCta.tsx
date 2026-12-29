import { UPDATES_FORM_ENABLED } from "../../lib/growth/updates-enabled"
import { Button } from "../ui/Button"
import { CopyCommand } from "../ui/CopyCommand"
import styles from "./blog.module.css"

/** The closing panel of every blog page, in the page container: the copy on the
 *  left and what to do about it on the right, as on /framework. On a post its
 *  heading takes the article's h2 rank, so the post title stays the largest. */
export function BlogCta({ rank = "section" }: { readonly rank?: "section" | "h2" }) {
  return (
    <section
      data-ui="panel"
      className={styles.cta}
      data-signal-surface="blog"
      aria-labelledby="blog-cta-title"
    >
      <div>
        <h2 id="blog-cta-title" className={rank === "h2" ? "text-h2" : "text-section"}>
          Build your own agent.
        </h2>
        <p>Scaffold a project and walk through every file it gives you.</p>
      </div>
      <div className={styles.ctaActions}>
        <CopyCommand
          command="npm create b4-app@latest my-agent"
          surface="blog"
          className={styles.command ?? ""}
        />
        <Button href="/docs/getting-started" data-cta-id="blog_cta_get_started">
          Read Getting Started
        </Button>
        {UPDATES_FORM_ENABLED ? (
          <a data-ui="text-link" href="/updates" data-cta-id="blog_cta_updates">
            Get updates from Brian
          </a>
        ) : null}
      </div>
    </section>
  )
}
