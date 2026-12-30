/// <reference lib="es2024.collection" />
import ts from "typescript6"
import type { Detail } from "../../lib/api/model"
import type { Model } from "./extract.mjs"

export type Binding = { detail: Detail; symbol: ts.Symbol; models: Model[] }
export function original(checker: ts.TypeChecker, symbol: ts.Symbol) {
  return symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
}
export function visible(model: Model) {
  return (
    !model.isProtected &&
    model.releaseTag !== "Internal" &&
    !/@internal\b/.test(model.docComment ?? "")
  )
}
export function references(models: Model[]): string[] {
  return models.flatMap((m) => [
    ...(m.excerptTokens ?? []).filter((t) => t.canonicalReference).map((t) => t.text),
    ...references((m.members ?? []).filter(visible)),
  ])
}

export function link(bindings: Binding[], checker: ts.TypeChecker) {
  const exports = Map.groupBy(bindings, (b) => b.symbol)
  for (const { detail, symbol, models } of bindings) {
    const alternates = exports
      .get(symbol)
      ?.filter((b) => b.detail !== detail)
      .map((b) => b.detail.href)
    if (alternates?.length) detail.aliases = alternates
    const names = new Set(references(models))
    const candidates = new Map<string, Set<ts.Symbol>>()
    function visit(node: ts.Node) {
      if (ts.isBlock(node)) return
      if (ts.isIdentifier(node) && names.has(node.text)) {
        const ref = checker.getSymbolAtLocation(node)
        if (ref) {
          const targets = candidates.get(node.text) ?? new Set()
          targets.add(original(checker, ref))
          candidates.set(node.text, targets)
        }
      }
      node.forEachChild(visit)
    }
    symbol.declarations?.forEach(visit)
    for (const [name, targets] of candidates) {
      if (targets.size !== 1) continue
      const options = exports.get([...targets][0] as ts.Symbol) ?? []
      const local = options.filter((b) => b.detail.importPath === detail.importPath)
      const direct = options.filter(
        (b) =>
          b.detail.name === name &&
          b.detail.importPath === b.detail.importPath.split("/").slice(0, 2).join("/"),
      )
      const best =
        local.find((b) => b.detail.name === name) ??
        (local.length === 1
          ? local[0]
          : direct.length === 1
            ? direct[0]
            : options.length === 1
              ? options[0]
              : undefined)
      if (best && best.detail !== detail) detail.links[name] = best.detail.href
    }
  }
}
