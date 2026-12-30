import { SiteLink } from "../ui/SiteLink"
import styles from "./logo-mark.module.css"
import type { Logo } from "./logos"

/**
 * One integration: its mark beside its name, linking to its docs. The name is
 * text and the mark is decoration, so a mark that fails to load costs nothing.
 *
 * `ctaId` has to be in `CTA_IDS`; click signals drop an id that is not.
 */
export function LogoMark({ logo, ctaId }: { readonly logo: Logo; readonly ctaId: string }) {
  const src = `/logos/${logo.slug}.svg`
  const { size = 20 } = logo
  return (
    <SiteLink href={logo.href} className={styles.link} data-cta-id={ctaId}>
      {logo.nameOnly ? null : logo.asSupplied ? (
        // biome-ignore lint/performance/noImgElement: a 20px SVG has nothing to optimize
        <img className={styles.image} src={src} alt="" width={20} height={20} loading="lazy" />
      ) : (
        <span
          className={styles.mark}
          style={{ maskImage: `url("${src}")`, width: size, height: size }}
          aria-hidden="true"
        />
      )}
      <span>{logo.name}</span>
    </SiteLink>
  )
}
