import { AppStore } from "../phone/AppStore"
import { PhoneScreen } from "../phone/PhoneScreen"
import { phoneMedia } from "../phone/phone-clips"
import { SiteLink } from "../ui/SiteLink"
import { iphone, iphoneSections } from "./copy"
import styles from "./home.module.css"

/**
 * What the iPhone app does, in the capability cards' own layout. Each card shows a
 * recording of the app, or its screenshot, or its words alone.
 */
export function IphoneChapter({ mediaFor = phoneMedia }: { mediaFor?: typeof phoneMedia }) {
  return (
    <section data-ui="section" aria-labelledby="iphone-title">
      <div data-ui="container">
        <div
          data-ui="section-heading"
          data-align="center"
          className={`${styles.centred} ${styles.intro}`}
        >
          <h2 id="iphone-title">{iphone.title}</h2>
          <p>{iphone.lead}</p>
          <p className={styles.store}>
            On the <AppStore />, for iOS 26 or later.
          </p>
        </div>
        <div className={styles.capabilities}>
          {iphoneSections.map(({ id, title, copy, link }) => {
            const media = mediaFor(id)
            return (
              <article key={id} className={styles.capability} aria-labelledby={`iphone-${id}`}>
                <div className={styles.capabilityCopy}>
                  <h3 id={`iphone-${id}`}>{title}</h3>
                  <p>{copy}</p>
                  <SiteLink href={link.href} data-ui="text-link" data-cta-id={link.ctaId}>
                    {link.label}
                  </SiteLink>
                </div>
                {media ? <PhoneScreen media={media} surface="home" /> : null}
              </article>
            )
          })}
        </div>
      </div>
    </section>
  )
}
