import { createHash } from "node:crypto"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import createMDX from "@next/mdx"
import type { NextConfig } from "next"
import { MDX_REHYPE_PLUGINS, MDX_REMARK_PLUGINS } from "./lib/mdx-plugins"

// Unhashed public files (favicons, brand kit) keep their URLs across deploys,
// so browsers may reuse them for a day and revalidate in the background for a
// week. HTML and route output keep the platform default (revalidate).
const PUBLIC_ASSET_CACHE_CONTROL = "public, max-age=86400, stale-while-revalidate=604800"
const RECORDING_CACHE_CONTROL = "public, max-age=31536000, immutable"

// Next applies headers before checking the filesystem. Emit literal paths at
// build time so a missing or overwritten recording never gets a year-long TTL.
export function recordingAssetSources(directory: string): string[] {
  const sources: string[] = []
  for (const file of readdirSync(directory, { withFileTypes: true })) {
    const match = /^([a-f0-9]{64})\.(?:json|txt|mp4|png|vtt)$/.exec(file.name)
    if (!file.isFile() || !match) continue
    const bytes = readFileSync(join(directory, file.name))
    if (createHash("sha256").update(bytes).digest("hex") === match[1]) {
      sources.push(`/docs-recordings/${file.name}`)
    }
  }
  return sources.sort()
}

// A Content-Security-Policy limited to directives that cannot break Next's
// inline hydration scripts, JSON-LD, or third-party media. A script-src policy
// needs per-request nonces (which forces dynamic rendering) or 'unsafe-inline'.
// No upgrade-insecure-requests: production is HTTPS-only under HSTS already,
// and it would rewrite same-origin assets when the site runs over plain HTTP.
const CONTENT_SECURITY_POLICY = [
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'self'",
  "form-action 'self'",
].join("; ")

export const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // Vercel's default is max-age=63072000 without includeSubDomains. No preload.
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()",
  },
  { key: "Content-Security-Policy", value: CONTENT_SECURITY_POLICY },
] as const

export const PUBLIC_ASSET_SOURCES = [
  "/brand/:path*",
  "/favicon.ico",
  "/favicon-:size(\\d+x\\d+).png",
  "/apple-touch-icon.png",
] as const

const nextConfig: NextConfig = {
  experimental: { useTypeScriptCli: true },
  reactStrictMode: true,
  // Same-origin PostHog ingest so the browser never calls a third-party host
  // directly. The static asset rule must come first: it is more specific than
  // the catch-all ingest rule.
  skipTrailingSlashRedirect: true,
  async rewrites() {
    return [
      {
        source: "/ingest/static/:path*",
        destination: "https://us-assets.i.posthog.com/static/:path*",
      },
      {
        source: "/ingest/:path*",
        destination: "https://us.i.posthog.com/:path*",
      },
    ]
  },
  // OG image modules read these at load; trace them in case a route renders on demand.
  outputFileTracingIncludes: {
    "/blog/*": [
      "./public/brand/brian.jpg",
      "./public/brand/identity/fonts/HankenGrotesk-600.ttf",
      "./public/brand/identity/logos/wordmark-ink.svg",
    ],
    "/opengraph-image": ["./public/brand/identity/fonts/HankenGrotesk-600.ttf"],
    "/api/markdown/**": ["./generated/api/**/*.json", "./content/docs/**/*.mdx"],
    "/llms-full.txt": ["./generated/api/**/*.json", "./content/docs/**/*.mdx"],
    "/og/docs/**": [
      "./generated/api/index.json",
      "./public/brand/identity/fonts/HankenGrotesk-600.ttf",
      "./public/brand/identity/fonts/HankenGrotesk-400.ttf",
      "./public/brand/identity/logos/wordmark-ink.svg",
    ],
  },
  pageExtensions: ["ts", "tsx", "md", "mdx"],
  typescript: { tsconfigPath: "./tsconfig.build.json" },
  async headers() {
    const recordings = recordingAssetSources(join(import.meta.dirname, "public/docs-recordings"))
    return [
      { source: "/:path*", headers: [...SECURITY_HEADERS] },
      ...PUBLIC_ASSET_SOURCES.map((source) => ({
        source,
        headers: [{ key: "Cache-Control", value: PUBLIC_ASSET_CACHE_CONTROL }],
      })),
      ...recordings.map((source) => ({
        source,
        headers: [{ key: "Cache-Control", value: RECORDING_CACHE_CONTROL }],
      })),
    ]
  },
  async redirects() {
    return [
      // skipTrailingSlashRedirect is on for the PostHog proxy, which turns off
      // Next's canonical trailing-slash redirect for every route. Restore it
      // for all paths except /ingest, where posthog-js needs trailing slashes.
      {
        source: "/:path((?!ingest(?:/|$)).*)/",
        destination: "/:path",
        permanent: true,
      },
      // The app page now selects the appropriate download for the current host.
      {
        source: "/app/download",
        destination: "/app",
        permanent: true,
      },
      // Next removes trailing slashes. An explicit file URL keeps the portable
      // identity page's relative assets working on the site and in the ZIP.
      {
        source: "/brand/identity",
        destination: "/brand/identity/index.html",
        permanent: true,
      },
      // A short link for outreach; set B4_CALL_URL to a booking page, else the form.
      {
        source: "/call",
        destination: process.env.B4_CALL_URL ?? "/updates",
        permanent: false,
      },
      // The research recipes became the flight-planner recipes (navlog series, PR 6).
      {
        source: "/docs/recipes/research-assistant",
        destination: "/docs/recipes/flight-planner",
        permanent: true,
      },
      {
        source: "/docs/recipes/research-web-ui",
        destination: "/docs/recipes/flight-planner-web-ui",
        permanent: true,
      },
    ]
  },
}

// A plugin path alone stays constant across edits. Include its inputs in
// the loader options so a warm Turbopack build refreshes compiled API links.
const apiNotesRevision = createHash("sha256")
  .update(readFileSync(join(import.meta.dirname, "lib/rehype-api-notes.mjs")))
  .update(readFileSync(join(import.meta.dirname, "lib/api/contracts.mjs")))
  .update(readFileSync(join(import.meta.dirname, "generated/api/index.json")))
  .digest("hex")

const withMDX = createMDX({
  options: {
    // Turbopack requires serializable plugin references — see lib/mdx-plugins.ts
    remarkPlugins: MDX_REMARK_PLUGINS,
    rehypePlugins: MDX_REHYPE_PLUGINS.map(([name, options]) =>
      name.endsWith("/rehype-api-notes.mjs") ? [name, { apiNotesRevision }] : [name, options],
    ),
  },
})

export default withMDX(nextConfig)
