import supplements from "../../content/api/supplements.json" with { type: "json" }
import example from "../../generated/api/routes.json" with { type: "json" }
import { contractLink } from "./contracts.mjs"
import { index, readDetail } from "./read.mjs"

const byImport = new Map(index.entries.map((entry) => [entry.importPath, []]))
for (const row of index.symbols) byImport.get(row.importPath).push(row)

function fence(code) {
  const delimiter = "`".repeat(
    Math.max(3, ...Array.from(code.matchAll(/`+/g), (m) => m[0].length + 1)),
  )
  return [`${delimiter}ts`, code, delimiter].join("\n")
}

function symbolMarkdown(detail, level) {
  const title = "#".repeat(level)
  const section = `${title}#`
  const parts = [
    `${title} ${detail.name}`,
    detail.summary,
    detail.deprecated && `Deprecated — ${detail.deprecated}`,
    fence(detail.importStatement),
    ...detail.signatures.map(fence),
    detail.remarks,
    detail.usage,
  ]
  if (detail.parameters.length)
    parts.push(
      `${section} Parameters`,
      detail.parameters
        .map((p) => `- \`${p.name}${p.optional ? "?" : ""}\` (${p.type}) ${p.description}`)
        .join("\n"),
    )
  if (detail.returns) parts.push(`${section} Returns`, detail.returns)
  if (detail.throws?.length) parts.push(`${section} Throws`, ...detail.throws)
  if (detail.members.length)
    parts.push(
      `${section} Members`,
      ...detail.members.flatMap((m) => [fence(m.signature), m.description]),
    )
  if (detail.examples.length)
    parts.push(
      `${section} Examples`,
      ...detail.examples.map((e) => (e.includes("```") ? e : fence(e))),
    )
  if (detail.source)
    parts.push(`[Source](https://github.com/cacheplane/b4run/blob/main/${detail.source})`)
  return parts.filter(Boolean).join("\n\n")
}

export function pageMarkdown(href) {
  const detail = readDetail(href)
  if (detail) return `${symbolMarkdown(detail, 1)}\n`
  const entry = index.entries.find((e) => e.href === href)
  if (!entry) return undefined
  return `${[
    `# ${entry.importPath}`,
    ...byImport.get(entry.importPath).map((s) => `- [${s.name}](${s.href}) — ${s.summary}`),
  ].join("\n")}\n`
}

// Preserve one CLI and llms-full topic per package, including secondary imports.
export function topicMarkdown(href, source) {
  if (href === "/docs/api/generated-routes")
    return (
      [source, "## Example generated declarations", fence(example.declarations)].join("\n\n") + "\n"
    )
  if (!href.startsWith("/docs/api/")) return source
  const entries = index.entries.filter((e) => e.href === href || e.href.startsWith(`${href}/~/`))
  if (!entries.length) return source
  return `${[
    source
      .replace(/^\{\/\* api-exports: [^ ]+ \*\/\}\n/gm, "")
      .replace(
        /^\[Browse exports\]\(#api-exports\)$/gm,
        `[Browse exports](https://b4.run${href}#api-exports)`,
      )
      .replace(/^```ts api-contract="([^"]+)"\n[\s\S]*?^```$/gm, (_, key) => {
        const link = contractLink(key)
        return `[${link.label}](https://b4.run${link.href})`
      })
      .trimEnd(),
    ...entries.flatMap((entry) => [
      `## ${entry.importPath} declarations`,
      ...byImport.get(entry.importPath).map((s) => symbolMarkdown(readDetail(s.href), 3)),
    ]),
  ].join("\n\n")}\n`
}

// Feed the existing independent compiler/contract checks and alias parser
// their original ownership table format, derived from public declarations.
export function withOwnershipTables(source) {
  return source.replace(/^\{\/\* api-exports: ([^ ]+) \*\/\}$/gm, (_, path) => {
    const listings = byImport.get(path)
    if (!listings) throw new Error(`Unknown API ownership section ${path}`)
    return [
      "| Export | Responsibility |",
      "|---|---|",
      ...listings.map(
        ({ name, summary, kind }) =>
          "| `" +
          name +
          "` | " +
          (supplements[path]?.[name] || summary || kind)
            .replace(/[\r\n]+/g, " ")
            .replaceAll("|", "&#124;")
            .replaceAll("<", "&lt;")
            .replaceAll("{", "&#123;") +
          " |",
      ),
    ].join("\n")
  })
}
