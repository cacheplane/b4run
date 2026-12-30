"use client"

import { ApiNavigation } from "./api/ApiNavigation"

import { API_REFERENCE_PAGES } from "./api-reference-pages"
import { DocsNavGroups, type DocsNavSectionGroup } from "./DocsNavGroups"
import { APP_DOCS_NAV, DOCS_NAV, isApiPath } from "./nav"

// Reuse the registered pages and their order within each topic. These tuples
// mirror the two sidebar inventories. The coverage test checks every href.
const [install, conversations, phone, accounts, agents] = APP_DOCS_NAV
const [
  start,
  build,
  capabilities,
  memory,
  clients,
  testing,
  secure,
  deploy,
  operate,
  recipes,
  reference,
] = DOCS_NAV

const topics: readonly DocsNavSectionGroup[] = [
  {
    label: "Use the app",
    sections: [
      { ...install, label: "Install and connect agents" },
      { label: "Conversations and agents", items: [...conversations.items, ...agents.items] },
      { ...phone, label: "iPhone companion" },
      accounts,
    ],
  },
  {
    label: "Build agents",
    sections: [
      { ...start, label: "Build your first agent" },
      { ...build, label: "Routes and tools" },
      capabilities,
      memory,
      clients,
    ],
  },
  { label: "Test and deploy", sections: [testing, secure, deploy, operate] },
  { label: "Recipes", sections: [{ ...recipes, label: "Examples and walkthroughs" }] },
  {
    label: "Reference",
    sections: [
      { label: "API packages", items: API_REFERENCE_PAGES },
      { ...reference, label: "CLI and configuration" },
    ],
  },
]

// Preserve guide browsing from reference pages. The API tree already lists
// every package and the index, so omit those duplicate links here.
const guides = topics.map((topic) => ({
  ...topic,
  sections: topic.sections.flatMap((section) => {
    const items = section.items.filter(({ href }) => !isApiPath(href))
    return items.length ? [{ ...section, items }] : []
  }),
}))

export function MobileDocsNav({
  pathname,
  onNavigate,
}: {
  readonly pathname: string
  readonly onNavigate: () => void
}) {
  if (isApiPath(pathname))
    return (
      <>
        <ApiNavigation key={pathname} pathname={pathname} onNavigate={onNavigate} />
        <DocsNavGroups variant="menu" pathname={pathname} onNavigate={onNavigate} groups={guides} />
      </>
    )
  return (
    <DocsNavGroups variant="menu" pathname={pathname} onNavigate={onNavigate} groups={topics} />
  )
}
