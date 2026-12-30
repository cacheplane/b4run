import styles from "./framework.module.css"
import { LogoMark } from "./LogoMark"
import { LOGO_ROWS, type Logo, type LogoRow, logoCtaId } from "./logos"

/** What the page's product works with, one row per kind. */
export function LogoBand({
  title = "What B4 works with",
  rows = LOGO_ROWS,
  ctaIdOf = (logo) => logoCtaId("logo", logo),
  className,
}: {
  readonly title?: string
  readonly rows?: readonly LogoRow[]
  readonly ctaIdOf?: (logo: Logo) => string
  readonly className?: string | undefined
}) {
  return (
    <section data-ui="section" aria-labelledby="works-with-title">
      <div data-ui="container" className={className}>
        <h2 id="works-with-title" className="sr-only">
          {title}
        </h2>
        {rows.map(({ label, items }) => {
          const id = `works-with-${label.toLowerCase().replaceAll(" ", "-")}`
          return (
            <div key={label} className={styles.logoRow}>
              <p id={id}>{label}</p>
              <div>
                <ul aria-labelledby={id}>
                  {items.map((logo) => (
                    <li key={logo.slug}>
                      <LogoMark logo={logo} ctaId={ctaIdOf(logo)} />
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}
