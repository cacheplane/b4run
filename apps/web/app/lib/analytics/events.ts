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
  "framework_hero_langgraph",
  "framework_hero_agent_protocol",
  "framework_hero_ag_ui",
  "framework_hero_langsmith",
  "framework_github",
  "framework_npm",
  "framework_logo_openai",
  "framework_logo_anthropic",
  "framework_logo_google",
  "framework_logo_mistral",
  "framework_logo_groq",
  "framework_logo_xai",
  "framework_logo_ollama",
  "framework_logo_openrouter",
  "framework_logo_agent_protocol",
  "framework_logo_ag_ui",
  "framework_logo_copilotkit",
  "framework_logo_react",
  "framework_logo_threadplane",
  "framework_logo_angular",
  "framework_logo_agent_workspace",
  "framework_logo_sqlite",
  "framework_logo_postgres",
  "framework_logo_pgvector",
  "framework_logo_langsmith",
  "framework_logo_node",
  "framework_logo_hono",
  "framework_logo_vercel",
  "framework_logo_docker",
  "framework_logo_kubernetes",
  "framework_files_routes",
  "framework_files_tools",
  "framework_guarded_permissions",
  "framework_guarded_sandbox",
  "framework_durable_persistence",
  "framework_durable_memory",
  "framework_protocols_agent_protocol",
  "framework_protocols_ag_ui",
  "framework_protocols_targets",
  "framework_visible_steps",
  "framework_visible_replies",
  "framework_visible_traces",
  "framework_tested_tests",
  "framework_tested_evals",
  "framework_shipped_deployment",
  "framework_quickstart",
  "framework_copy_prompt",
  "framework_migrate",
  "framework_source_github",
  "framework_source_npm",
  "framework_all_questions",
  "framework_question_langgraph",
  "framework_question_migrate",
  "framework_question_production",
  "framework_question_app",
  "framework_article",
  "framework_all_articles",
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
