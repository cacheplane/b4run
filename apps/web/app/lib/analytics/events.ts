export const SIGNAL_EVENTS = {
  siteCtaClick: "site:cta_click",
  siteExternalLinkClick: "site:external_link_click",
  siteInstallCommandCopyClick: "site:install_command_copy_click",
  siteInstallCommandCopied: "site:install_command_copied",
  siteEngagedTime: "site:engaged_time",
  siteFilmPlay: "site:film_play",
  docsSearchOpen: "docs:search_open",
  docsSearchResultClick: "docs:search_result_click",
  docsCopyCodeClick: "docs:copy_code_click",
  docsCodeCopied: "docs:code_copied",
  blogCopyCodeClick: "blog:copy_code_click",
  blogCodeCopied: "blog:code_copied",
  siteFormSubmit: "site:form_submit",
  siteFormSuccess: "site:form_success",
  siteFormFail: "site:form_fail",
  siteContactAccepted: "site:contact_accepted",
} as const

export type SignalEventName = (typeof SIGNAL_EVENTS)[keyof typeof SIGNAL_EVENTS]

export const SIGNAL_SURFACES = [
  "header",
  "mobile_nav",
  "footer",
  "home",
  "download",
  "framework",
  "docs",
  "blog",
] as const

export type SignalSurface = (typeof SIGNAL_SURFACES)[number]

export const CTA_IDS = [
  "header_get_started",
  "header_blog",
  "header_github",
  "header_agent_workspace",
  "header_framework",
  "header_download",
  "footer_github",
  "footer_npm",
  "footer_live_demo",
  "footer_rss",
  "footer_updates",
  "footer_download",
  "footer_framework",
  "home_download",
  "home_app_docs",
  "home_download_closing",
  "home_app_docs_closing",
  "home_framework",
  "framework_get_started",
  "framework_get_started_closing",
  "framework_live_demo",
  "blog_cta_get_started",
  "blog_cta_updates",
  "docs_prompt_copy",
  "download_mac_zip",
  "download_beta_releases",
] as const

export type CtaId = (typeof CTA_IDS)[number]

export interface SignalProperties {
  readonly cta_id?: CtaId
  readonly surface?: SignalSurface
  readonly destination_url?: string
  readonly destination_host?: string
  readonly engaged_seconds?: 10 | 30
  readonly code_lang?: string
  readonly source_page?: string
  readonly form?: "founder_updates"
  readonly failure_reason?: string
  readonly email_kind?: "work" | "personal"
  /** The name of a silent film on a landing page. */
  readonly film?: string
}
