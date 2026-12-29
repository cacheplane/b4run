import styles from "./framework.module.css"
import { LogoMark } from "./LogoMark"
import { LOGO_ROWS, logoCtaId } from "./logos"

/** What B4 works with, one row per kind. */
export function LogoBand() {
  return (
    <section data-ui="section" aria-label="What B4 works with">
      <div data-ui="container">
        <div className={styles.logos}>
          {LOGO_ROWS.map(({ label, note, items }) => {
            const id = `works-with-${label.toLowerCase().replaceAll(" ", "-")}`
            return (
              <div key={label} className={styles.logoRow}>
                <h2 id={id}>{label}</h2>
                <div>
                  <ul aria-labelledby={id}>
                    {items.map((logo) => (
                      <li key={logo.slug}>
                        <LogoMark logo={logo} ctaId={logoCtaId("logo", logo)} />
                      </li>
                    ))}
                  </ul>
                  {note ? <p>{note}</p> : null}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}
