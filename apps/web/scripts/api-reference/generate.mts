import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, relative, resolve } from "node:path"
import ts from "typescript6"
import { routeExample } from "../../../../scripts/lib/api-route-example.mjs"
import { publicExportNames } from "../../../../scripts/lib/docs-api-inventory.mjs"
import { ARTIFACT_REGISTRY } from "../../app/components/docs/api-reference"
import {
  type ApiIndex,
  type ApiMember,
  type Detail,
  type Entry,
  type Listing,
  segment,
  symbolHref,
  validateHrefs,
} from "../../lib/api/model"
import { compile } from "./compile.mjs"
import { docs } from "./docs.mjs"
import { extract, type Model } from "./extract.mjs"
import { type Binding, link, original, visible } from "./links.mjs"
import { compare, output, registry, root } from "./registry.mjs"

function excerpt(m: Model, range?: { startIndex: number; endIndex: number }) {
  return (
    m.excerptTokens
      ?.slice(range?.startIndex, range?.endIndex)
      .map((t) => t.text)
      .join("")
      .trim() ?? ""
  )
}
function signature(m: Model): string {
  const text = excerpt(m)
  if (m.kind === "Variable") return `export declare ${m.isReadonly ? "const" : "let"} ${text};`
  if (m.members) {
    const separator = m.kind === "Enum" ? ",\n" : "\n"
    const body = m.members
      .filter(visible)
      .map((child) => signature(child).replace(/^/gm, "  "))
      .join(separator)
    return `${text} {\n${body}\n}`
  }
  return text
}

function members(models: Model[], prefix = "", seen = new Set<string>()): ApiMember[] {
  return models.flatMap((m) =>
    (m.members ?? []).filter(visible).flatMap((child) => {
      const name =
        prefix + (child.name ?? (child.kind === "Constructor" ? "constructor" : child.kind))
      const base = `member-${segment(name)}`
      let anchor = base
      for (let i = 2; seen.has(anchor); i++) anchor = `${base}-${i}`
      seen.add(anchor)
      const comment = docs(child.docComment)
      return [
        {
          name,
          anchor,
          signature: signature(child),
          description: [comment.summary, comment.remarks, comment.deprecated]
            .filter(Boolean)
            .join("\n\n"),
        },
        ...members([child], `${name}.`, seen),
      ]
    }),
  )
}

export function normalize(
  entry: Entry,
  name: string,
  typeOnly: boolean,
  models: Model[],
  source: string,
  summary: string,
): Detail {
  const { importPath } = entry
  const href = symbolHref(importPath, name)
  const comments = models.map((m) => docs(m.docComment))
  const comment = comments[0]
  if (!comment) throw new Error(`Missing declaration ${importPath}#${name}`)
  const imported = name === "default" ? "defaultExport" : `{ ${name} }`
  const parameters = models.flatMap((m, i) =>
    (m.parameters ?? []).map((p) => ({
      name: p.parameterName,
      optional: p.isOptional,
      type: excerpt(m, p.parameterTypeTokenRange),
      description: comments[i]?.params.get(p.parameterName) ?? "",
    })),
  )
  const returns = [
    ...new Set(
      models
        .map((m, i) =>
          [m.returnTypeTokenRange ? excerpt(m, m.returnTypeTokenRange) : "", comments[i]?.returns]
            .filter(Boolean)
            .join(" — "),
        )
        .filter(Boolean),
    ),
  ].join("\n")
  const kinds = [...new Set(models.map((m) => m.kind))]
  const plain = (value: string) => value.replaceAll("`", "").replace(/\s+/g, " ").trim()
  const usage =
    summary && comment.summary && plain(comment.summary) !== plain(summary) ? summary : ""
  return {
    id: `${importPath}#${name}`,
    name,
    importPath,
    kind: kinds.join(" + "),
    href,
    file: `${href.replace("/docs/api/", "symbols/")}.json`,
    source,
    summary: plain(comment.summary || summary),
    ...(usage ? { usage } : {}),
    ...(comment.deprecated ? { deprecated: comment.deprecated } : {}),
    typeOnly,
    importStatement: `import ${typeOnly ? "type " : ""}${imported} from "${importPath}"`,
    signatures: models.map(signature),
    links: {},
    parameters,
    members: members(models),
    ...(comment.remarks ? { remarks: comment.remarks } : {}),
    ...(returns ? { returns } : {}),
    examples: comments.flatMap((c) => c.examples),
    throws: comments.flatMap((c) => c.throws),
  }
}

function listing({
  id,
  name,
  importPath,
  kind,
  href,
  file,
  summary,
  deprecated,
  typeOnly,
}: Detail): Listing {
  return {
    id,
    name,
    importPath,
    kind,
    href,
    file,
    summary,
    typeOnly,
    ...(deprecated ? { deprecated } : {}),
  }
}

export function containsLocalPath(json: string, directory: string) {
  // Compare whole path components. A checkout at /work must allow /workspace.
  const normalized = directory.replaceAll("\\", "/")
  const text = json.replaceAll("\\\\", "/")
  return (
    text.includes(JSON.stringify(normalized)) ||
    text.includes(JSON.stringify(`${normalized}/`).slice(1, -1)) ||
    text.includes("node_modules/")
  )
}

function snapshot(entries: Entry[], bindings: Binding[]) {
  const index: ApiIndex = {
    schemaVersion: 1,
    entries,
    symbols: bindings.map((b) => listing(b.detail)),
  }
  validateHrefs([...entries, ...index.symbols].map((e) => e.href))
  const hrefs = new Set(index.symbols.map((s) => s.href))
  const records = new Map<string, string>([["index.json", `${JSON.stringify(index)}\n`]])
  for (const { detail } of bindings) {
    const refs = [...Object.values(detail.links), ...(detail.aliases ?? [])]
    if (
      records.has(detail.file) ||
      refs.some((ref) => !hrefs.has(ref)) ||
      !detail.signatures.every(Boolean)
    )
      throw new Error(`Invalid API record ${detail.id}`)
    const json = `${JSON.stringify(detail, null, 2)}\n`
    if (containsLocalPath(json, root)) throw new Error(`Local path leaked in ${detail.id}`)
    records.set(detail.file, json)
  }
  return records
}

export function publish(records: Map<string, string>, target: string, check: boolean) {
  const existing = existsSync(target)
    ? readdirSync(target, { recursive: true, withFileTypes: true })
        .filter((item) => !item.isDirectory())
        .map((item) => relative(target, resolve(item.parentPath, item.name)))
    : []
  const files = new Set(existing)
  const stale = [...new Set([...existing, ...records.keys()])]
    .sort()
    .filter(
      (file) =>
        !files.has(file) || records.get(file) !== readFileSync(resolve(target, file), "utf8"),
    )
  if (!stale.length) return
  if (check)
    throw new Error(
      "Stale API snapshot. Run pnpm --dir apps/web api:generate. Changed files: " +
        stale.slice(0, 12).join(", "),
    )
  mkdirSync(dirname(target), { recursive: true })
  const stage = mkdtempSync(resolve(dirname(target), ".api-"))
  const old = resolve(stage, "old")
  const next = resolve(stage, "next")
  try {
    for (const [file, bytes] of records) {
      const path = resolve(next, file)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, bytes)
    }
    if (existsSync(target)) renameSync(target, old)
    try {
      renameSync(next, target)
    } catch (error) {
      if (existsSync(old)) renameSync(old, target)
      throw error
    }
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

export function bind(
  entry: Entry,
  symbols: ts.Symbol[],
  checker: ts.TypeChecker,
  raw: Model[],
  supplements?: Record<string, string>,
) {
  const { importPath, source } = entry
  const bindings: Binding[] = []
  const models = Map.groupBy(raw, (m) => m.name)
  const aliases = Map.groupBy(symbols, (s) => original(checker, s))
  for (const exported of symbols) {
    const symbol = original(checker, exported)
    const declaration = symbol.declarations?.[0]
    if (!declaration) throw new Error(`Missing declaration ${importPath}#${exported.name}`)
    const typeOnly =
      !(symbol.flags & ts.SymbolFlags.Value) ||
      !!exported.declarations?.some(
        (d) => ts.isExportSpecifier(d) && (d.isTypeOnly || d.parent.parent.isTypeOnly),
      )
    // Extractor can collapse named aliases or use the local name of a default
    // export. Match another spelling only when it shares the same declaration.
    const localName = ts.getNameOfDeclaration(declaration)?.getText()
    const spellings = aliases.get(symbol)?.map((other) => other.name) ?? []
    if (exported.name === "default" && localName) spellings.push(localName)
    let items = models.get(exported.name) ?? spellings.flatMap((name) => models.get(name) ?? [])
    if (items.length && exported.name !== "default" && items[0]?.name !== exported.name) {
      items = items.map((m) => ({
        ...m,
        excerptTokens:
          m.excerptTokens?.map((token, i) =>
            i === 0
              ? { ...token, text: token.text.replace(new RegExp(`\\b${m.name}\\b`), exported.name) }
              : token,
          ) ?? [],
      }))
    }
    let path = relative(root, declaration.getSourceFile().fileName)
    // External re-exports (currently Command) are deliberately omitted from the
    // Extractor model. Document the actual export clause at its public barrel.
    if (!items.length && path.includes("node_modules/")) {
      const specifier = exported.declarations?.find(ts.isExportSpecifier)
      if (specifier) {
        path = source
        items = [
          {
            name: exported.name,
            kind: ts.isClassDeclaration(declaration) ? "Class" : "External",
            excerptTokens: [{ text: specifier.parent.parent.getText() }],
          },
        ]
      }
    }
    if (!items.length || items.some((m) => !visible(m)) || !path.startsWith("packages/"))
      throw new Error(`Unsupported API ${importPath}#${exported.name} from ${path}`)
    const detail = normalize(
      entry,
      exported.name,
      typeOnly,
      items,
      path,
      supplements?.[exported.name] ?? "",
    )
    bindings.push({ symbol, models: items, detail })
  }

  return bindings
}

export async function generate(check: boolean) {
  const { entries, paths, inventory } = await registry()
  const expected = publicExportNames(inventory, ARTIFACT_REGISTRY) as Record<string, string[]>
  const supplements: Record<string, Record<string, string>> = JSON.parse(
    readFileSync(resolve(root, "apps/web/content/api/supplements.json"), "utf8"),
  )
  const stage = mkdtempSync(resolve(tmpdir(), "b4-api-"))
  try {
    const { program, declarations } = compile(paths, stage)
    const checker = program.getTypeChecker()
    const read = extract(stage, declarations)
    const bindings: Binding[] = []
    for (const entry of entries) {
      const { importPath, source } = entry
      const barrel = program.getSourceFile(resolve(root, source))
      const module = barrel && checker.getSymbolAtLocation(barrel)
      if (!module) throw new Error(`Missing module ${source}`)
      const symbols = checker.getExportsOfModule(module).sort((a, b) => compare(a.name, b.name))
      if (!symbols.length || symbols.map((s) => s.name).join() !== expected[importPath]?.join())
        throw new Error(`Source inventory mismatch ${importPath} at ${source}`)
      bindings.push(...bind(entry, symbols, checker, read(entry), supplements[importPath]))
    }
    link(bindings, checker)
    const records = snapshot(entries, bindings)
    const { renderB4Types } = await import(
      resolve(root, "packages/core/src/typegen/render-route-types.ts")
    )
    records.set(
      "routes.json",
      JSON.stringify({ declarations: routeExample(renderB4Types) }, null, 2) + "\n",
    )
    publish(records, output, check)
    console.log(
      `${check ? "Checked" : "Generated"} ${bindings.length} symbols across ${entries.length} entrypoints`,
    )
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}
