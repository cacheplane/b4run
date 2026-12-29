import demoMedia from "../../../lib/demo-media.json"
import { NAVLOG_DEMO_URL } from "../../site-links"
import { SiteLink } from "../../ui/SiteLink"
import demo from "../demo.module.css"
import { AutoplayVideo } from "./AutoplayVideo"
import styles from "./video.module.css"

const media = demoMedia.productLoop

/**
 * "See it run": the navlog demo video (docs/brand/demo), served from Blob with
 * the poster in public/. It plays, muted, once it scrolls into view
 * (`AutoplayVideo`); until then the poster, whose size reserves the frame, is
 * the only thing the section loads.
 */
export function DemoVideo() {
  return (
    <section id="demo" data-ui="section" aria-labelledby="demo-title">
      <div data-ui="container">
        <div data-ui="section-heading">
          <h2 id="demo-title">Watch a real agent plan a flight.</h2>
          <p>
            The navlog example plans a VFR flight for a Cessna 172N. Each feature shows in code,
            then running in the Workbench: the route, the computed weather verdict, the approval
            before filing, and the memory that restores the thread.
          </p>
        </div>
        <figure className={styles.figure}>
          <div data-ui="frame">
            <AutoplayVideo
              className={styles.video}
              poster={media.poster}
              width={1440}
              height={810}
              ariaLabel={media.ariaLabel}
              file={media.mp4}
            >
              <source src={media.webm} type="video/webm" />
              <source src={media.mp4} type="video/mp4" />
            </AutoplayVideo>
          </div>
          <figcaption className={demo.links}>
            <SiteLink data-ui="text-link" href={NAVLOG_DEMO_URL} data-cta-id="framework_live_demo">
              Fly it live
            </SiteLink>
            <SiteLink data-ui="text-link" href="/blog/how-we-built-navlog">
              How we built it
            </SiteLink>
            <SiteLink data-ui="text-link" href={media.transcript}>
              Transcript
            </SiteLink>
          </figcaption>
        </figure>
      </div>
    </section>
  )
}
