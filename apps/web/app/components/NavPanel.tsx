import styles from "./homepage/header.module.css"
import type { NavPanelData } from "./site-links"
import { Icon } from "./ui/Icon"
import { SiteLink } from "./ui/SiteLink"

export function NavPanel({ panel, onNavigate }: { panel: NavPanelData; onNavigate: () => void }) {
  const { columns, footer } = panel
  return (
    <div className={styles.panel}>
      <div className={styles.columns}>
        {columns.map(({ heading, items }) => (
          <div key={heading ?? panel.label} className={heading ? styles.column : styles.grid}>
            {heading && <p className={styles.heading}>{heading}</p>}
            {items.map((item) => (
              <SiteLink
                key={item.href}
                className={styles.item}
                data-no-arrow
                data-cta-id={item.cta}
                href={item.href}
                onClick={onNavigate}
              >
                <span className={styles.chip}>
                  <Icon name={item.icon} />
                </span>
                <span>
                  <strong>
                    {item.label}
                    {item.soon && <small>Coming soon</small>}
                    {item.href.startsWith("https:") && <Icon name="arrowUpRight" />}
                  </strong>
                  <span className={styles.description}>{item.description}</span>
                </span>
                {!item.href.startsWith("https:") && (
                  <span className={styles.mobileChevron}>
                    <Icon name="chevronRight" />
                  </span>
                )}
              </SiteLink>
            ))}
          </div>
        ))}
      </div>
      <SiteLink
        className={styles.panelFooter}
        href={footer.href}
        data-cta-id={footer.cta}
        onClick={onNavigate}
      >
        {footer.label}
        <span className={styles.chip}>
          <Icon name="arrowRight" />
        </span>
      </SiteLink>
    </div>
  )
}
