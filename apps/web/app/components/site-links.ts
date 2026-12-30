import type { CtaId } from "../lib/analytics/events"
import type { IconName } from "./ui/Icon"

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

interface NavItem {
  label: string
  description: string
  href: string
  icon: IconName
  soon?: boolean
  cta?: CtaId
}
export interface NavPanelData {
  label: string
  path: string
  columns: { heading?: string; items: NavItem[] }[]
  footer: { label: string; href: string; cta?: CtaId }
}
export const NAV_PANELS: NavPanelData[] = [
  {
    label: "Agent Workspace",
    path: "/app",
    columns: [
      {
        items: [
          {
            label: "Overview",
            href: "/app",
            icon: "window",
            description: "See Agent Workspace in action.",
            cta: "header_agent_workspace",
          },
          {
            label: "Supported agents",
            href: "/app#capabilities-title",
            icon: "agents",
            description: "Codex, Claude Code and B4.",
          },
          {
            label: "Install and sign in",
            href: "/docs/app/install",
            icon: "download",
            description: "Set up your Mac and account.",
          },
          {
            label: "iPhone companion",
            href: "/docs/app/iphone",
            icon: "phone",
            description: "Follow work on the go.",
          },
        ],
      },
    ],
    footer: { label: "Workspace docs", href: "/docs/app" },
  },
  {
    label: "Framework",
    path: "/framework",
    columns: [
      {
        items: [
          {
            label: "Overview",
            href: "/framework",
            icon: "code",
            description: "Build agents in TypeScript.",
            cta: "header_framework",
          },
          {
            label: "Agent tour",
            href: "/framework#first-agent",
            icon: "folder",
            description: "Explore an agent folder, file by file.",
          },
          {
            label: "Examples",
            href: "https://github.com/cacheplane/b4run/tree/main/examples",
            icon: "copy",
            description: "Browse projects on GitHub.",
          },
          {
            label: "Live demo",
            href: NAVLOG_DEMO_URL,
            icon: "play",
            description: "Try the Navlog flight planner.",
          },
        ],
      },
    ],
    footer: { label: "Get started", href: "/docs/getting-started" },
  },
  {
    label: "Docs",
    path: "/docs",
    columns: [
      {
        heading: "Agent Workspace",
        items: [
          {
            label: "Workspace guide",
            href: "/docs/app",
            icon: "window",
            description: "Learn how the Mac app works.",
          },
          {
            label: "First conversation",
            href: "/docs/app/first-conversation",
            icon: "chat",
            description: "Send a message to an agent.",
          },
          {
            label: "Troubleshooting",
            href: "/docs/app/troubleshooting",
            icon: "info",
            description: "Fix common setup issues.",
          },
        ],
      },
      {
        heading: "Framework",
        items: [
          {
            label: "Framework quickstart",
            href: "/docs/getting-started",
            icon: "play",
            description: "Run your first TypeScript agent.",
          },
          {
            label: "Recipes",
            href: "/docs/recipes",
            icon: "page",
            description: "Follow step-by-step examples.",
          },
          {
            label: "Deployment",
            href: "/docs/deployment",
            icon: "upload",
            description: "Compare hosting options.",
          },
        ],
      },
      {
        heading: "Reference",
        items: [
          {
            label: "API reference",
            href: "/docs/api",
            icon: "code",
            description: "Look up packages and exports.",
          },
          {
            label: "CLI reference",
            href: "/docs/cli",
            icon: "terminal",
            description: "Find commands and flags.",
          },
          {
            label: "Configuration",
            href: "/docs/configuration",
            icon: "settings",
            description: "Check settings and defaults.",
          },
        ],
      },
    ],
    footer: { label: "All documentation", href: "/docs", cta: "header_get_started" },
  },
]
