import type { CtaId } from "../lib/analytics/events"

/**
 * Destinations the site links to from more than one place, and the primary
 * navigation the header and the mobile menu share.
 *
 * `NAVLOG_DEMO_URL` is the deployed navlog example (examples/navlog: the web
 * client on Vercel, its B4.run server on Railway). External hrefs open in a new
 * tab through `SiteLink`.
 */
export const NAVLOG_DEMO_URL = "https://navlog-web.vercel.app"

export const REPOSITORY_URL = "https://github.com/cacheplane/b4run"

/** The Agent Workspace landing page, which has the download: where every "Download" goes. */
export const DOWNLOAD_PATH = "/app"

/**
 * The iPhone app's App Store page. TODO(owner): set it once Apple gives the listing
 * an address. While it is null the site says "App Store" in words, without a link.
 */
export const APP_STORE_URL: string | null = null

export const BRAND_KIT_PATH = "/brand/b4-run-brand-assets.zip"

export interface SiteNavLink {
  readonly label: string
  readonly href: string
  readonly headerCtaId: CtaId
  readonly active: boolean
}

const SITE_NAV = [
  { label: "Agent Workspace", href: DOWNLOAD_PATH, headerCtaId: "header_agent_workspace" },
  { label: "Framework", href: "/framework", headerCtaId: "header_framework" },
  { label: "Docs", href: "/docs", headerCtaId: "header_get_started" },
  { label: "Blog", href: "/blog", headerCtaId: "header_blog" },
] as const

/** The primary links, with the one covering `pathname` marked active. */
export function siteNavFor(pathname: string): readonly SiteNavLink[] {
  return SITE_NAV.map((link) => ({
    ...link,
    active: pathname === link.href || pathname.startsWith(`${link.href}/`),
  }))
}
