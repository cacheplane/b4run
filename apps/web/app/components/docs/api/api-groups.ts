import { API_REFERENCE_PAGES, type ApiReferencePage } from "../api-reference-pages"

/**
 * How `/docs/api` groups the published packages. Also the order the previous
 * and next links follow. A test keeps this in step with PACKAGE_CATALOG and
 * API_REFERENCE_PAGES, so a new package cannot go missing from the index.
 */
export const API_GROUPS = [
  {
    id: "core-framework",
    label: "Core framework",
    names: [
      "@b4run/sdk",
      "@b4run/cli",
      "@b4run/core",
      "b4:routes",
      "@b4run/langgraph",
      "@b4run/langchain",
    ],
  },
  {
    id: "capabilities-and-integrations",
    label: "Capabilities and integrations",
    names: ["@b4run/ag-ui", "@b4run/permissions", "@b4run/workspace", "@b4run/sandbox"],
  },
  {
    id: "storage-and-memory",
    label: "Storage and memory",
    names: [
      "@b4run/memory",
      "@b4run/memory-pgvector",
      "@b4run/sqlite-storage",
      "@b4run/postgres-storage",
    ],
  },
  {
    id: "testing-and-evals",
    label: "Testing and evals",
    names: ["@b4run/testing", "@b4run/evals"],
  },
  {
    id: "tooling",
    label: "Tooling",
    names: [
      "create-b4-app",
      "@b4run/inspector",
      "@b4run/vite-plugin",
      "@b4run/devkit",
      "@b4run/config-typescript",
      "@b4run/config-biome",
    ],
  },
] as const satisfies readonly {
  readonly id: string
  readonly label: string
  readonly names: readonly string[]
}[]

/** `b4:routes` is generated, so it has no package row in the catalog table. */
export const GENERATED_ROUTES_ENTRY = {
  name: "b4:routes",
  href: "/docs/api/generated-routes",
  purpose: "Generated route, tool, and state types for your application.",
} as const

const pagesByName = new Map<string, ApiReferencePage>(
  API_REFERENCE_PAGES.map((page) => [page.surfaceName, page]),
)

/** The focused reference pages in index order. */
export const ORDERED_API_PAGES: readonly ApiReferencePage[] = API_GROUPS.flatMap(({ names }) =>
  names.flatMap((name) => pagesByName.get(name) ?? []),
)

export function apiSiblingsFor(href: string): {
  readonly prev?: ApiReferencePage
  readonly next?: ApiReferencePage
} {
  const index = ORDERED_API_PAGES.findIndex((page) => page.href === href)
  if (index === -1) return {}
  const prev = ORDERED_API_PAGES[index - 1]
  const next = ORDERED_API_PAGES[index + 1]
  return { ...(prev ? { prev } : {}), ...(next ? { next } : {}) }
}
