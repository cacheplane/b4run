import type { CtaId } from "../lib/analytics/events"
import { UPDATES_FORM_ENABLED } from "../lib/growth/updates-enabled"
import { BrandLogo } from "./BrandLogo"
import styles from "./footer.module.css"
import { BRAND_KIT_PATH, DOWNLOAD_PATH, NAVLOG_DEMO_URL } from "./site-links"
import { SiteLink } from "./ui/SiteLink"

interface LinkItem {
  readonly label: string
  readonly href: string
  /** Same-origin files (RSS, llms.txt) must bypass the client router and open in a new tab. */
  readonly target?: "_blank"
  readonly download?: true
  /** Gives the link a call-to-action id for click signals. */
  readonly ctaId?: CtaId
}

interface Column {
  readonly heading: string
  readonly items: readonly LinkItem[]
}

const COLUMNS: readonly Column[] = [
  {
    heading: "Product",
    items: [
      { label: "Agent Workspace", href: DOWNLOAD_PATH, ctaId: "footer_download" },
      { label: "Framework", href: "/framework", ctaId: "footer_framework" },
      { label: "Docs", href: "/docs" },
      { label: "Live demo", href: NAVLOG_DEMO_URL, ctaId: "footer_live_demo" },
      { label: "Examples", href: "https://github.com/cacheplane/b4run/tree/main/examples" },
    ],
  },
  {
    heading: "Resources",
    items: [
      { label: "Blog", href: "/blog" },
      ...(UPDATES_FORM_ENABLED
        ? [{ label: "Updates", href: "/updates", ctaId: "footer_updates" } as const]
        : []),
      { label: "GitHub", href: "https://github.com/cacheplane/b4run", ctaId: "footer_github" },
      { label: "npm", href: "https://www.npmjs.com/org/b4run", ctaId: "footer_npm" },
      { label: "RSS feed", href: "/blog/rss.xml", target: "_blank", ctaId: "footer_rss" },
      { label: "llms.txt", href: "/llms.txt", target: "_blank" },
      { label: "Brand kit", href: BRAND_KIT_PATH, download: true },
    ],
  },
  {
    heading: "Open source family",
    items: [
      { label: "Threadplane", href: "https://threadplane.ai", ctaId: "footer_threadplane" },
      { label: "Hashbrown", href: "https://hashbrown.dev", ctaId: "footer_hashbrown" },
      { label: "Pretable", href: "https://pretable.ai", ctaId: "footer_pretable" },
    ],
  },
  {
    heading: "Legal",
    items: [
      { label: "Privacy", href: "/privacy" },
      { label: "MIT License", href: "https://github.com/cacheplane/b4run/blob/main/LICENSE" },
      {
        label: "Code of Conduct",
        href: "https://github.com/cacheplane/b4run/blob/main/CODE_OF_CONDUCT.md",
      },
      { label: "Security", href: "https://github.com/cacheplane/b4run/blob/main/SECURITY.md" },
    ],
  },
]

/* Whose the marks on the site are: B4.run's own first, then the others'. The Dropbox
   sentence stands as it was when it stood alone. */
const TRADEMARKS = [
  "B4.run is a trademark of LiveLoveApp, LLC.",
  "Dropbox is a trademark of Dropbox, Inc. B4.run is not affiliated with Dropbox.",
  "Claude and Claude Code are trademarks of Anthropic, PBC.",
  "OpenAI, ChatGPT and Codex are trademarks of OpenAI.",
  "LangChain, LangGraph and LangSmith are trademarks of LangChain, Inc.",
  "Mac, macOS, iPhone and App Store are trademarks of Apple Inc.",
  "Docker is a trademark of Docker, Inc.",
  "Kubernetes and Helm are trademarks of The Linux Foundation.",
  "Rust is a trademark of the Rust Foundation.",
] as const

function FooterLink({ label, href, target, download, ctaId }: LinkItem) {
  return (
    <SiteLink
      href={href}
      {...(target !== undefined ? { target } : {})}
      {...(download !== undefined ? { download } : {})}
      {...(ctaId !== undefined ? { "data-cta-id": ctaId } : {})}
      className={styles.link}
    >
      {label}
    </SiteLink>
  )
}

export function Footer() {
  return (
    <footer data-site-footer data-signal-surface="footer" className={styles.footer}>
      <div data-ui="container" className={styles.inner}>
        <div className={styles.grid}>
          <div className={styles.brand}>
            <BrandLogo variant="dark" />
            <p className={styles.tagline}>Dropbox for agents.</p>
          </div>
          {COLUMNS.map((col) => (
            <div key={col.heading} className={styles.column}>
              <h2>{col.heading}</h2>
              <ul>
                {col.items.map((item) => (
                  <li key={item.label}>
                    <FooterLink {...item} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className={styles.base}>
          <p>{`© ${new Date().getFullYear()} B4.run`}</p>
          <p>
            <SiteLink href="https://github.com/cacheplane/b4run/blob/main/LICENSE">
              MIT license
            </SiteLink>
          </p>
        </div>
        {/* The tagline names another company's product, and the pages show other owners' marks. */}
        <p className={styles.legal}>
          {TRADEMARKS.join(" ")} All other names and logos belong to their owners. B4.run is not
          affiliated with, or endorsed by, any of them.
        </p>
      </div>
    </footer>
  )
}
