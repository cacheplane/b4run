import { spawnSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { createRequire } from "node:module"
import { basename, dirname, join, relative, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { withOwnershipTables } from "../apps/web/lib/api/markdown.mjs"
import { index as apiIndex } from "../apps/web/lib/api/read.mjs"
import {
  resolvePublicPackageTiers,
  validatePackageReadme,
  validateRootReadme,
} from "./lib/readme-contracts.mjs"

const repoRoot = resolve(import.meta.dirname, "..")

function maskText(value) {
  return value.replace(/[^\r\n]/g, " ")
}

function maskFencedCode(source) {
  let fence = null
  return source
    .split(/(?<=\n)/)
    .map((line) => {
      const content = line.replace(/\r?\n$/, "")
      if (fence) {
        const activeFence = fence
        const closingRun = /^[ \t]{0,3}([`~]+)[ \t]*$/.exec(content)?.[1]
        const closesFence =
          closingRun !== undefined &&
          closingRun.length >= activeFence.length &&
          [...closingRun].every((character) => character === activeFence.character)
        if (closesFence) fence = null
        return maskText(line)
      }

      const openingMatch = /^[ \t]{0,3}(`{3,}|~{3,})(.*)$/.exec(content)
      const opening = openingMatch?.[1]
      if (!opening || (opening[0] === "`" && openingMatch?.[2]?.includes("`"))) return line
      fence = { character: opening[0], length: opening.length }
      return maskText(line)
    })
    .join("")
}

function maskRange(characters, start, end) {
  for (let index = start; index < end; index++) {
    if (characters[index] !== "\r" && characters[index] !== "\n") characters[index] = " "
  }
}

function inlineCodeEnd(source, start, delimiterLength) {
  let index = start + delimiterLength
  while (index < source.length && source[index] !== "\r" && source[index] !== "\n") {
    if (source[index] !== "`") {
      index++
      continue
    }
    let runEnd = index
    while (source[runEnd] === "`") runEnd++
    if (runEnd - index === delimiterLength) return runEnd
    index = runEnd
  }
  return -1
}

function maskInlineCodeAndComments(source) {
  const characters = source.split("")
  let index = 0
  while (index < source.length) {
    if (source.startsWith("<!--", index)) {
      const closing = source.indexOf("-->", index + 4)
      const end = closing === -1 ? source.length : closing + 3
      maskRange(characters, index, end)
      index = end
      continue
    }
    if (source.startsWith("{/*", index)) {
      const closing = source.indexOf("*/}", index + 3)
      const end = closing === -1 ? source.length : closing + 3
      maskRange(characters, index, end)
      index = end
      continue
    }
    if (source[index] === "`") {
      let runEnd = index
      while (source[runEnd] === "`") runEnd++
      const end = inlineCodeEnd(source, index, runEnd - index)
      if (end !== -1) {
        maskRange(characters, index, end)
        index = end
        continue
      }
      index = runEnd
      continue
    }
    index++
  }
  return characters.join("")
}

function maskMarkdownCodeAndComments(source) {
  return maskInlineCodeAndComments(maskFencedCode(source))
}

function maskLeadingYamlFrontmatter(source) {
  const opening = /^(?:\uFEFF)?---[ \t]*(?:\r?\n|$)/.exec(source)
  if (!opening) return source

  const remainder = source.slice(opening[0].length)
  const closing = /^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/m.exec(remainder)
  if (closing?.index === undefined) return source

  const characters = source.split("")
  maskRange(characters, 0, opening[0].length + closing.index + closing[0].length)
  return characters.join("")
}

function codeSpanDelimiterLength(source, start) {
  let end = start
  while (source[end] === "`") end++
  return end - start
}

function normalizeCodeSpans(source) {
  let normalized = ""
  let index = 0
  while (index < source.length) {
    if (source[index] !== "`") {
      normalized += source[index]
      index++
      continue
    }

    const delimiterLength = codeSpanDelimiterLength(source, index)
    let closingIndex = index + delimiterLength
    while (closingIndex < source.length) {
      const candidate = source.indexOf("`", closingIndex)
      if (candidate === -1) break
      const candidateLength = codeSpanDelimiterLength(source, candidate)
      if (candidateLength === delimiterLength) {
        let content = source.slice(index + delimiterLength, candidate).replace(/\r\n?|\n/g, " ")
        if (content.startsWith(" ") && content.endsWith(" ") && /[^ ]/.test(content)) {
          content = content.slice(1, -1)
        }
        normalized += content
        index = candidate + delimiterLength
        closingIndex = -1
        break
      }
      closingIndex = candidate + candidateLength
    }

    if (closingIndex !== -1) {
      normalized += "`".repeat(delimiterLength)
      index += delimiterLength
    }
  }
  return normalized
}

function normalizeAtxHeading(line) {
  const content = line
    .replace(/^[ \t]{0,3}#[ \t]+/, "")
    .replace(/[ \t]+#+[ \t]*$/, "")
    .trim()
  return normalizeCodeSpans(content)
}

function firstRenderedMdxH1(source) {
  const masked = maskMarkdownCodeAndComments(maskLeadingYamlFrontmatter(source))
  const heading = /^[ \t]{0,3}#[ \t]+/m.exec(masked)
  if (heading?.index === undefined) return null

  const lineEnd = source.indexOf("\n", heading.index)
  return normalizeAtxHeading(source.slice(heading.index, lineEnd === -1 ? source.length : lineEnd))
}

function unwrapExpression(expression) {
  let current = expression
  while (
    tsCompiler.isParenthesizedExpression(current) ||
    tsCompiler.isAssertionExpression(current) ||
    tsCompiler.isSatisfiesExpression(current)
  ) {
    current = current.expression
  }
  return current
}

function objectLiteralMetadataTitle(initializer) {
  const titles = []
  for (const property of initializer.properties) {
    if (tsCompiler.isSpreadAssignment(property)) return null
    const name = property.name
    if (
      (!tsCompiler.isIdentifier(name) && !tsCompiler.isStringLiteral(name)) ||
      name.text !== "title"
    )
      continue
    if (!tsCompiler.isPropertyAssignment(property)) return null
    const title = unwrapExpression(property.initializer)
    if (!tsCompiler.isStringLiteral(title)) return null
    titles.push(title.text)
  }
  return titles.length === 1 ? titles[0] : null
}

const canonicalSeoResolverPath = resolve(repoRoot, "apps/web/app/seo/resolve.ts")

function canonicalResolverImport(wrapperPath, importTarget) {
  if (typeof wrapperPath !== "string" || !importTarget.startsWith(".")) return false
  const resolvedImport = resolve(dirname(wrapperPath), importTarget)
  const resolvedModulePath = resolvedImport.endsWith(".ts")
    ? resolvedImport
    : `${resolvedImport}.ts`
  return resolvedModulePath === canonicalSeoResolverPath
}

function resolverBackedMetadata(initializer, checker, seoTitlesByPath, wrapperPath) {
  if (
    !tsCompiler.isCallExpression(initializer) ||
    !tsCompiler.isIdentifier(initializer.expression) ||
    initializer.arguments.length !== 1
  ) {
    return null
  }

  const outerImport = importTargetForSymbol(checker, initializer.expression, "toMetadata")
  const resolution = unwrapExpression(initializer.arguments[0])
  if (
    !outerImport ||
    !canonicalResolverImport(wrapperPath, outerImport) ||
    !tsCompiler.isCallExpression(resolution) ||
    !tsCompiler.isIdentifier(resolution.expression) ||
    resolution.arguments.length !== 1
  ) {
    return null
  }

  const innerImport = importTargetForSymbol(checker, resolution.expression, "resolveStaticSeoPage")
  const route = unwrapExpression(resolution.arguments[0])
  if (innerImport !== outerImport || !tsCompiler.isStringLiteral(route)) return null

  return {
    metadataRoute: route.text,
    metadataTitle:
      typeof seoTitlesByPath?.[route.text] === "string" ? seoTitlesByPath[route.text] : null,
  }
}

function exportedMetadata(sourceFile, checker, seoTitlesByPath, wrapperPath) {
  for (const statement of sourceFile.statements) {
    if (!tsCompiler.isVariableStatement(statement)) continue
    if (
      !statement.modifiers?.some(
        (modifier) => modifier.kind === tsCompiler.SyntaxKind.ExportKeyword,
      )
    )
      continue
    if (!(statement.declarationList.flags & tsCompiler.NodeFlags.Const)) continue

    for (const declaration of statement.declarationList.declarations) {
      if (!tsCompiler.isIdentifier(declaration.name) || declaration.name.text !== "metadata")
        continue
      if (!declaration.initializer) return { metadataTitle: null, metadataRoute: null }
      const initializer = unwrapExpression(declaration.initializer)
      if (tsCompiler.isObjectLiteralExpression(initializer)) {
        return {
          metadataTitle: objectLiteralMetadataTitle(initializer),
          metadataRoute: null,
        }
      }
      return (
        resolverBackedMetadata(initializer, checker, seoTitlesByPath, wrapperPath) ?? {
          metadataTitle: null,
          metadataRoute: null,
        }
      )
    }
  }
  return { metadataTitle: null, metadataRoute: null }
}

function resolverMetadataContractFailures({
  canonicalHref,
  seoTitlesByPath,
  metadataRoute,
  docsPageHref,
}) {
  if (typeof canonicalHref !== "string" || !Object.hasOwn(seoTitlesByPath ?? {}, canonicalHref)) {
    return []
  }
  if (metadataRoute === null) {
    return [`registry-backed route ${canonicalHref} requires resolver metadata`]
  }

  const failures = []
  if (metadataRoute !== canonicalHref) {
    failures.push(
      `metadata resolver route ${JSON.stringify(metadataRoute)} does not match canonical route ${JSON.stringify(canonicalHref)}`,
    )
  }
  if (metadataRoute !== docsPageHref) {
    failures.push(
      `metadata resolver route ${JSON.stringify(metadataRoute)} does not match DocsPage href ${JSON.stringify(docsPageHref)}`,
    )
  }
  return failures
}

function importTargetForSymbol(checker, identifier, expectedImportedName) {
  const symbol = checker.getSymbolAtLocation(identifier)
  const declaration = symbol?.declarations?.[0]
  if (!declaration) return null

  let importDeclaration = null
  if (tsCompiler.isImportClause(declaration)) {
    if (
      expectedImportedName !== "default" ||
      !declaration.name ||
      declaration.name.text !== identifier.text
    ) {
      return null
    }
    importDeclaration = declaration.parent
  } else if (tsCompiler.isImportSpecifier(declaration)) {
    const importedName = declaration.propertyName?.text ?? declaration.name.text
    if (importedName !== expectedImportedName) return null
    importDeclaration = declaration.parent.parent.parent
  }

  return importDeclaration &&
    tsCompiler.isImportDeclaration(importDeclaration) &&
    tsCompiler.isStringLiteral(importDeclaration.moduleSpecifier)
    ? importDeclaration.moduleSpecifier.text
    : null
}

function nonGeneratorPageFunction(functionNode) {
  return functionNode.asteriskToken ? null : functionNode
}

function defaultExportedFunction(sourceFile, checker) {
  for (const statement of sourceFile.statements) {
    if (
      tsCompiler.isFunctionDeclaration(statement) &&
      statement.modifiers?.some(
        (modifier) => modifier.kind === tsCompiler.SyntaxKind.DefaultKeyword,
      ) &&
      statement.modifiers.some((modifier) => modifier.kind === tsCompiler.SyntaxKind.ExportKeyword)
    ) {
      return nonGeneratorPageFunction(statement)
    }
    if (!tsCompiler.isExportAssignment(statement) || statement.isExportEquals) continue

    const expression = unwrapExpression(statement.expression)
    if (tsCompiler.isFunctionExpression(expression) || tsCompiler.isArrowFunction(expression)) {
      return nonGeneratorPageFunction(expression)
    }
    if (!tsCompiler.isIdentifier(expression)) continue

    const declaration = checker.getSymbolAtLocation(expression)?.declarations?.[0]
    if (declaration && tsCompiler.isFunctionDeclaration(declaration)) {
      return nonGeneratorPageFunction(declaration)
    }
    if (declaration && tsCompiler.isVariableDeclaration(declaration) && declaration.initializer) {
      const initializer = unwrapExpression(declaration.initializer)
      if (tsCompiler.isFunctionExpression(initializer) || tsCompiler.isArrowFunction(initializer)) {
        return nonGeneratorPageFunction(initializer)
      }
    }
  }
  return null
}

function defaultPageReturn(functionNode) {
  if (tsCompiler.isArrowFunction(functionNode) && !tsCompiler.isBlock(functionNode.body)) {
    return unwrapExpression(functionNode.body)
  }
  if (!functionNode.body || !tsCompiler.isBlock(functionNode.body)) return null
  const [statement] = functionNode.body.statements
  return functionNode.body.statements.length === 1 &&
    statement &&
    tsCompiler.isReturnStatement(statement) &&
    statement.expression
    ? unwrapExpression(statement.expression)
    : null
}

function wrapperContract(sourceFile, checker) {
  const pageFunction = defaultExportedFunction(sourceFile, checker)
  const node = pageFunction ? defaultPageReturn(pageFunction) : null
  if (
    !node ||
    !tsCompiler.isJsxSelfClosingElement(node) ||
    !tsCompiler.isIdentifier(node.tagName)
  ) {
    return { contentImportTarget: null, docsPageImportTarget: null, docsPageHref: null }
  }

  let href = null
  let contentExpression = null
  let validAttributes = true
  let hrefCount = 0
  let contentCount = 0
  for (const property of node.attributes.properties) {
    if (tsCompiler.isJsxSpreadAttribute(property)) {
      validAttributes = false
      continue
    }
    if (!tsCompiler.isJsxAttribute(property) || !tsCompiler.isIdentifier(property.name)) continue
    if (property.name.text === "href") {
      hrefCount++
      if (property.initializer && tsCompiler.isStringLiteral(property.initializer)) {
        href = property.initializer.text
      }
    }
    if (property.name.text === "Content") {
      contentCount++
      if (
        property.initializer &&
        tsCompiler.isJsxExpression(property.initializer) &&
        property.initializer.expression &&
        tsCompiler.isIdentifier(property.initializer.expression)
      ) {
        contentExpression = property.initializer.expression
      }
    }
  }
  validAttributes &&= hrefCount === 1 && contentCount === 1
  return {
    contentImportTarget:
      !validAttributes || contentExpression === null
        ? null
        : importTargetForSymbol(checker, contentExpression, "default"),
    docsPageImportTarget: validAttributes
      ? importTargetForSymbol(checker, node.tagName, "DocsPage")
      : null,
    docsPageHref: validAttributes ? href : null,
  }
}

function analyzeDocTitlesBatch(fixtures) {
  const wrapperPaths = fixtures.map(
    ({ wrapperPath }, index) => wrapperPath ?? `/wrapper-${index}.tsx`,
  )
  const sourceByPath = new Map(
    fixtures.map(({ wrapperSource }, index) => [wrapperPaths[index], wrapperSource]),
  )
  const compilerHost = {
    ...tsCompiler.createCompilerHost({ jsx: tsCompiler.JsxEmit.Preserve, noLib: true }),
    getSourceFile: (fileName, languageVersion) => {
      const source = sourceByPath.get(fileName)
      return source === undefined
        ? undefined
        : tsCompiler.createSourceFile(
            fileName,
            source,
            languageVersion,
            true,
            tsCompiler.ScriptKind.TSX,
          )
    },
    fileExists: (fileName) => sourceByPath.has(fileName),
    readFile: (fileName) => sourceByPath.get(fileName),
  }
  const program = tsCompiler.createProgram({
    rootNames: [...sourceByPath.keys()],
    options: { jsx: tsCompiler.JsxEmit.Preserve, noLib: true },
    host: compilerHost,
  })
  const checker = program.getTypeChecker()
  return fixtures.map(({ mdxSource, seoTitlesByPath, canonicalHref }, index) => {
    const wrapperPath = wrapperPaths[index]
    const sourceFile = program.getSourceFile(wrapperPath)
    const metadata = sourceFile
      ? exportedMetadata(sourceFile, checker, seoTitlesByPath, wrapperPath)
      : { metadataTitle: null, metadataRoute: null }
    const wrapper = sourceFile
      ? wrapperContract(sourceFile, checker)
      : {
          contentImportTarget: null,
          docsPageImportTarget: null,
          docsPageHref: null,
        }
    return {
      firstH1: firstRenderedMdxH1(mdxSource),
      ...metadata,
      metadataContractFailures: resolverMetadataContractFailures({
        canonicalHref,
        seoTitlesByPath,
        metadataRoute: metadata.metadataRoute,
        docsPageHref: wrapper.docsPageHref,
      }),
      ...wrapper,
    }
  })
}

function analyzeDocTitles(fixture) {
  return analyzeDocTitlesBatch([fixture])[0]
}

function staticSeoTitles(source) {
  const sourceFile = tsCompiler.createSourceFile(
    "/seo-registry.ts",
    source,
    tsCompiler.ScriptTarget.Latest,
    true,
    tsCompiler.ScriptKind.TS,
  )
  const stringConstants = new Map()
  const pageConstants = new Map()

  function stringValue(expression) {
    const value = unwrapExpression(expression)
    if (tsCompiler.isStringLiteral(value)) return value.text
    return tsCompiler.isIdentifier(value) ? (stringConstants.get(value.text) ?? null) : null
  }

  function stringProperty(object, propertyName) {
    const matches = object.properties.filter(
      (property) =>
        tsCompiler.isPropertyAssignment(property) &&
        ((tsCompiler.isIdentifier(property.name) && property.name.text === propertyName) ||
          (tsCompiler.isStringLiteral(property.name) && property.name.text === propertyName)),
    )
    if (matches.length !== 1) return null
    return stringValue(matches[0].initializer)
  }

  for (const statement of sourceFile.statements) {
    if (!tsCompiler.isVariableStatement(statement)) continue
    for (const declaration of statement.declarationList.declarations) {
      if (!tsCompiler.isIdentifier(declaration.name) || !declaration.initializer) continue
      const value = stringValue(declaration.initializer)
      if (value !== null) stringConstants.set(declaration.name.text, value)
    }
  }

  for (const statement of sourceFile.statements) {
    if (!tsCompiler.isVariableStatement(statement)) continue
    for (const declaration of statement.declarationList.declarations) {
      if (
        !tsCompiler.isIdentifier(declaration.name) ||
        declaration.name.text !== "DOCS_SEO_ENTRIES" ||
        !declaration.initializer
      )
        continue
      const initializer = unwrapExpression(declaration.initializer)
      if (!tsCompiler.isArrayLiteralExpression(initializer)) continue

      const titles = {}
      for (const element of initializer.elements) {
        const entry = unwrapExpression(element)
        if (!tsCompiler.isObjectLiteralExpression(entry)) continue
        const path = stringProperty(entry, "path")
        const title = stringProperty(entry, "title")
        if (path !== null && title !== null) titles[path] = title
      }
      if (Object.keys(titles).length > 0) return titles
    }
  }

  for (const statement of sourceFile.statements) {
    if (!tsCompiler.isVariableStatement(statement)) continue
    for (const declaration of statement.declarationList.declarations) {
      if (!tsCompiler.isIdentifier(declaration.name) || !declaration.initializer) continue
      const initializer = unwrapExpression(declaration.initializer)
      if (!tsCompiler.isObjectLiteralExpression(initializer)) continue
      const path = stringProperty(initializer, "path")
      const title = stringProperty(initializer, "title")
      if (path !== null && title !== null) pageConstants.set(declaration.name.text, { path, title })
    }
  }

  const titles = {}
  for (const statement of sourceFile.statements) {
    if (!tsCompiler.isVariableStatement(statement)) continue
    for (const declaration of statement.declarationList.declarations) {
      if (
        !tsCompiler.isIdentifier(declaration.name) ||
        declaration.name.text !== "STATIC_SEO_PAGES" ||
        !declaration.initializer
      )
        continue
      const initializer = unwrapExpression(declaration.initializer)
      if (!tsCompiler.isObjectLiteralExpression(initializer)) continue
      for (const property of initializer.properties) {
        if (!tsCompiler.isPropertyAssignment(property)) continue
        const key = tsCompiler.isComputedPropertyName(property.name)
          ? stringValue(property.name.expression)
          : tsCompiler.isStringLiteral(property.name)
            ? property.name.text
            : null
        const pageExpression = unwrapExpression(property.initializer)
        const page = tsCompiler.isIdentifier(pageExpression)
          ? pageConstants.get(pageExpression.text)
          : undefined
        if (key !== null && page?.path === key) titles[key] = page.title
      }
    }
  }
  return titles
}

function isMarkdownImage(source, linkStart) {
  if (source[linkStart - 1] !== "!") return false
  let backslashes = 0
  for (let index = linkStart - 2; index >= 0 && source[index] === "\\"; index--) backslashes++
  return backslashes % 2 === 0
}

function linkDestinationOccurrences(source) {
  const masked = maskMarkdownCodeAndComments(source)
  const occurrences = []
  const markdownLink = /\[[^\]]*\]\(\s*<?([^\s)>]+)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g
  for (const match of masked.matchAll(markdownLink)) {
    if (match[1] && !isMarkdownImage(masked, match.index)) {
      occurrences.push({ index: match.index, destination: match[1] })
    }
  }
  for (const match of masked.matchAll(/\bhref\s*(?::|=)\s*["']([^"']+)["']/g)) {
    if (match[1]) {
      occurrences.push({ index: match.index, destination: match[1] })
    }
  }
  for (const match of masked.matchAll(/^[ \t]{0,3}\[[^\]\r\n]+\]:[ \t]*<?([^\s>]+)>?/gm)) {
    if (match[1]) {
      occurrences.push({ index: match.index, destination: match[1] })
    }
  }
  return occurrences.sort((left, right) => left.index - right.index)
}

function linkDestinations(source) {
  return linkDestinationOccurrences(source).map(({ destination }) => destination)
}

function analyzeCompatibilityStub({ source, retainedHeading, canonicalHref, maxChars = 600 }) {
  const headingSource = maskMarkdownCodeAndComments(source)
  const headings = [...headingSource.matchAll(/^(#{1,6})[ \t]+(.+?)[ \t]*$/gm)].map((match) => {
    const lineEnd = source.indexOf("\n", match.index)
    const originalLine = source.slice(match.index, lineEnd === -1 ? source.length : lineEnd)
    return {
      index: match.index,
      level: match[1].length,
      // Heading discovery uses the masked source so fences/comments cannot
      // create boundaries, but matching uses the original line so inline-code
      // delimiters remain part of an exact retained heading contract.
      text: originalLine
        .replace(/^#{1,6}\s+/, "")
        .replace(/[ \t]+#+[ \t]*$/, "")
        .trim(),
    }
  })
  const headingIndex = headings.findIndex((heading) => heading.text === retainedHeading)
  if (headingIndex === -1) {
    return {
      found: false,
      stub: "",
      destinations: [],
      charCount: 0,
      maxChars,
      hasCanonicalLink: false,
      exceedsMaxChars: false,
    }
  }

  const heading = headings[headingIndex]
  const nextHeading = headings
    .slice(headingIndex + 1)
    .find((candidate) => candidate.level <= heading.level)
  const stub = source.slice(heading.index, nextHeading?.index ?? source.length).trim()
  const destinations = linkDestinations(stub)
  return {
    found: true,
    stub,
    destinations,
    charCount: stub.length,
    maxChars,
    hasCanonicalLink: destinations.includes(canonicalHref),
    exceedsMaxChars: stub.length > maxChars,
  }
}

function hastText(node) {
  if (node.type === "text") return typeof node.value === "string" ? node.value : ""
  return (node.children ?? []).map(hastText).join("")
}

function effectiveLiteralMdxId(attributes = []) {
  for (let index = attributes.length - 1; index >= 0; index--) {
    const attribute = attributes[index]
    if (attribute.type === "mdxJsxExpressionAttribute") return null
    if (attribute.type !== "mdxJsxAttribute" || attribute.name !== "id") continue
    return typeof attribute.value === "string" && attribute.value !== "" ? attribute.value : null
  }
  return null
}

function collectMarkdownAnalysisNodes() {
  return (tree, file) => {
    const headings = []
    const explicitIds = []
    function visit(node) {
      if (node.type === "element" && /^h[1-6]$/.test(node.tagName ?? "")) {
        const id = node.properties?.id
        const index = node.position?.start?.offset
        if (typeof id === "string" && typeof index === "number") {
          headings.push({
            id,
            index,
            level: Number(node.tagName.slice(1)),
            text: hastText(node),
          })
        }
      }
      if (
        (node.type === "mdxJsxFlowElement" || node.type === "mdxJsxTextElement") &&
        node.name === "span"
      ) {
        const id = effectiveLiteralMdxId(node.attributes)
        if (id) explicitIds.push(id)
      }
      for (const child of node.children ?? []) visit(child)
    }
    visit(tree)
    file.data.maintainedMarkdownAnalysis = { headings, explicitIds }
  }
}

async function resolveMdxPlugins(specs, requireFromWeb) {
  return await Promise.all(
    specs.map(async ([name, options]) => {
      const module = await import(pathToFileURL(requireFromWeb.resolve(name)).href)
      return [module.default, options]
    }),
  )
}

function markdownAnalysis(file, source) {
  const format = file.toLowerCase().endsWith(".mdx")
    ? "mdx"
    : file.toLowerCase().endsWith(".md")
      ? "md"
      : null
  if (!format) throw new Error(`Unsupported documentation format: ${file}`)

  const processed = markdownAnalysisProcessors[format].processSync({ path: file, value: source })
  const analysis = processed.data.maintainedMarkdownAnalysis
  if (!analysis || !Array.isArray(analysis.headings) || !Array.isArray(analysis.explicitIds)) {
    throw new Error(`${file}: documentation analysis did not produce heading identities`)
  }
  return analysis
}

function markdownHeadings(file, source) {
  return markdownAnalysis(file, source).headings
}

function maintainedHeadingIds(file, source, onDuplicateId = () => {}) {
  const { headings, explicitIds } = markdownAnalysis(file, source)
  const ids = new Set(headings.map(({ id }) => id))
  for (const id of explicitIds) {
    if (ids.has(id)) onDuplicateId(id)
    ids.add(id)
  }
  return ids
}

function hasExhaustiveApiSymbolInventory(source, knownSymbols, threshold = 5) {
  const masked = maskFencedCode(source)
    .replace(/<!--[\s\S]*?-->/g, (comment) => maskText(comment))
    .replace(/{\/\*[\s\S]*?\*\/}/g, (comment) => maskText(comment))
  const blocks = masked.split(/\n[ \t]*\n/).filter((block) => block.trim() !== "")
  for (const block of blocks) {
    const mentioned = new Set()
    for (const symbol of knownSymbols) {
      if (block.includes(`\`${symbol}\``)) mentioned.add(symbol)
    }
    const isDense =
      mentioned.size >= threshold &&
      knownSymbols.size > 0 &&
      mentioned.size / knownSymbols.size >= 0.6
    if (!isDense) continue

    const blockLines = block.split(/\r?\n/)
    const symbolFirst = new Set()
    for (const line of blockLines) {
      const content = line
        .trimStart()
        .replace(/^(?:[-*+]\s+|\d+[.)]\s+)/, "")
        .replace(/^\|\s*/, "")
      for (const symbol of mentioned) {
        if (content.startsWith(`\`${symbol}\``)) symbolFirst.add(symbol)
      }
    }
    if (symbolFirst.size >= threshold) return true

    const symbolBearingLines = blockLines.flatMap((line) => {
      const symbols = [...mentioned].filter((symbol) => line.includes(`\`${symbol}\``))
      return symbols.length === 0 ? [] : [{ line, symbolCount: symbols.length }]
    })
    const isDescriptiveWorkflowList =
      symbolBearingLines.length >= 2 &&
      symbolBearingLines.every(
        ({ line, symbolCount }) =>
          /^(?:[-*+]\s+|\d+[.)]\s+)/.test(line.trimStart()) && symbolCount <= 1,
      )
    if (!isDescriptiveWorkflowList) return true
  }
  return false
}

function markdownSectionRange(file, source, predicate) {
  const headings = markdownHeadings(file, source)
  const headingIndex = headings.findIndex(predicate)
  const heading = headings[headingIndex]
  if (!heading) return null
  const nextHeading = headings.slice(headingIndex + 1).find((entry) => entry.level <= heading.level)
  return { start: heading.index, end: nextHeading?.index ?? source.length }
}

function movedLinkGuardViolations(file, source, contracts) {
  const contractsByHref = new Map(contracts.map((contract) => [contract.legacyHref, contract]))
  return linkDestinationOccurrences(source).flatMap(({ index, destination }) => {
    const normalized = normalizeMaintainedDocsDestination(destination)
    const contract = normalized ? contractsByHref.get(normalized) : undefined
    if (!contract) return []
    const fragment = contract.legacyHref.split("#")[1]
    const compatibilityRange = fragment
      ? markdownSectionRange(file, source, (heading) => heading.id === fragment)
      : null
    if (
      file === contract.legacyFile &&
      compatibilityRange &&
      index >= compatibilityRange.start &&
      index < compatibilityRange.end
    ) {
      return []
    }
    return [`${file}: ${contract.legacyHref} -> ${contract.canonicalHref}`]
  })
}

function canonicalOwnerGuardViolations(file, source, contracts) {
  return contracts.flatMap(({ heading, required }) => {
    const range = markdownSectionRange(file, source, (candidate) => candidate.text === heading)
    const destinations = range
      ? linkDestinationOccurrences(source.slice(range.start, range.end)).flatMap(
          ({ destination }) => {
            const normalized = normalizeMaintainedDocsDestination(destination)
            return normalized ? [normalized] : []
          },
        )
      : []
    return required
      .filter((href) => !destinations.includes(href))
      .map((href) => `${heading}: missing ${href}`)
  })
}

const EXPECTED_API_REFERENCE_PAGE_TUPLES = [
  ["@b4run/sdk", "/docs/api/sdk", "@b4run/sdk", ["@b4run/sdk"], "API Reference", "/docs/api"],
  ["@b4run/cli", "/docs/api/cli", "@b4run/cli", ["@b4run/cli"], "API Reference", "/docs/api"],
  ["@b4run/core", "/docs/api/core", "@b4run/core", ["@b4run/core"], "API Reference", "/docs/api"],
  [
    "@b4run/ag-ui",
    "/docs/api/ag-ui",
    "@b4run/ag-ui",
    ["@b4run/ag-ui"],
    "API Reference",
    "/docs/api",
  ],
  [
    "@b4run/memory",
    "/docs/api/memory",
    "@b4run/memory",
    ["@b4run/memory"],
    "API Reference",
    "/docs/api",
  ],
  [
    "@b4run/memory-pgvector",
    "/docs/api/memory-pgvector",
    "@b4run/memory-pgvector",
    ["@b4run/memory-pgvector"],
    "API Reference",
    "/docs/api",
  ],
  [
    "@b4run/postgres-storage",
    "/docs/api/postgres-storage",
    "@b4run/postgres-storage",
    ["@b4run/postgres-storage"],
    "API Reference",
    "/docs/api",
  ],
  [
    "@b4run/testing",
    "/docs/api/testing",
    "@b4run/testing",
    ["@b4run/testing"],
    "API Reference",
    "/docs/api",
  ],
  [
    "@b4run/evals",
    "/docs/api/evals",
    "@b4run/evals",
    ["@b4run/evals"],
    "API Reference",
    "/docs/api",
  ],
  [
    "b4:routes",
    "/docs/api/generated-routes",
    "b4:routes",
    ["@b4run/cli", "@b4run/core"],
    "API Reference",
    "/docs/api",
  ],
  [
    "@b4run/permissions",
    "/docs/api/permissions",
    "@b4run/permissions",
    ["@b4run/permissions"],
    "API Reference",
    "/docs/api",
  ],
  [
    "@b4run/workspace",
    "/docs/api/workspace",
    "@b4run/workspace",
    ["@b4run/workspace"],
    "API Reference",
    "/docs/api",
  ],
  [
    "@b4run/sandbox",
    "/docs/api/sandbox",
    "@b4run/sandbox",
    ["@b4run/sandbox"],
    "API Reference",
    "/docs/api",
  ],
  [
    "@b4run/langgraph",
    "/docs/api/langgraph",
    "@b4run/langgraph",
    ["@b4run/langgraph"],
    "API Reference",
    "/docs/api",
  ],
  [
    "@b4run/langchain",
    "/docs/api/langchain",
    "@b4run/langchain",
    ["@b4run/langchain"],
    "API Reference",
    "/docs/api",
  ],
  [
    "@b4run/sqlite-storage",
    "/docs/api/sqlite-storage",
    "@b4run/sqlite-storage",
    ["@b4run/sqlite-storage"],
    "API Reference",
    "/docs/api",
  ],
]

const EXPECTED_API_ARTIFACT_POLICY_TUPLES = [
  ["import:@b4run/sdk:.", "detailed", "surfaceKind", "typescript-runtime"],
  [
    "import:@b4run/sdk:./internal/runtime-identity",
    "internal",
    "surfaceKind",
    "typescript-runtime",
  ],
  ["import:@b4run/sdk:./internal/runtime-schema", "internal", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/sdk:./pure", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/sdk:./testing", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/sdk:./tool-step.schema.json", "detailed", "surfaceKind", "metadata"],
  ["import:@b4run/sdk:./answer.schema.json", "detailed", "surfaceKind", "metadata"],
  ["import:@b4run/sdk:./agent-protocol", "catalog-only", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/sdk:./agent-protocol.schema.json", "catalog-only", "surfaceKind", "metadata"],
  ["import:@b4run/sdk:./agent-protocol.fixtures.json", "catalog-only", "surfaceKind", "metadata"],
  ["import:@b4run/cli:.", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/cli:./fetch", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/cli:./runtime", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/cli:./testing", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/cli:./workspace", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/core:.", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/core:./node", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/core:./internal/compiler", "internal", "surfaceKind", "typescript-runtime"],
  [
    "import:@b4run/core:./internal/permission-continuation",
    "internal",
    "surfaceKind",
    "typescript-runtime",
  ],
  ["import:@b4run/ag-ui:.", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/ag-ui:./sse", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/ag-ui:./client", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/ag-ui:./view", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/ag-ui:./react", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/ag-ui:./react/copilotkit", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/ag-ui:./angular", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/ag-ui:./angular/events", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/ag-ui:./angular/copilotkit", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/ag-ui:./copilotkit-runtime", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/ag-ui:./styles.css", "catalog-only", "surfaceKind", "style-asset"],
  ["import:@b4run/memory:.", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/memory:./browse", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/memory:./namespace", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/memory:./reconcile", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/memory-pgvector:.", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/postgres-storage:.", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/postgres-storage:./node", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/testing:.", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/evals:.", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/permissions:.", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/permissions:./node", "detailed", "surfaceKind", "typescript-runtime"],
  [
    "import:@b4run/permissions:./internal/rule-coordinator",
    "internal",
    "surfaceKind",
    "typescript-runtime",
  ],
  ["import:@b4run/workspace:.", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/workspace:./node", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/sandbox:.", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/sandbox:./testing", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/langgraph:.", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/langgraph:./define-entry", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/langgraph:./route-module", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/langgraph:./ui", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/langchain:.", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/langchain:./internal/runtime", "internal", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/langchain:./package.json", "detailed", "surfaceKind", "metadata"],
  ["import:@b4run/sqlite-storage:.", "detailed", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/config-biome:.", "internal", "surfaceKind", "config-artifact"],
  ["import:@b4run/config-biome:./biome", "internal", "surfaceKind", "config-artifact"],
  ["import:@b4run/config-typescript:.", "internal", "surfaceKind", "config-artifact"],
  ["import:@b4run/config-typescript:./base", "internal", "surfaceKind", "config-artifact"],
  ["import:@b4run/config-typescript:./library", "internal", "surfaceKind", "config-artifact"],
  ["import:@b4run/config-typescript:./node", "internal", "surfaceKind", "config-artifact"],
  ["import:@b4run/config-typescript:./nextjs", "internal", "surfaceKind", "config-artifact"],
  ["import:@b4run/devkit:.", "internal", "surfaceKind", "typescript-runtime"],
  ["import:@b4run/vite-plugin:.", "internal", "surfaceKind", "typescript-runtime"],
  ["operated:@b4run/cli:bin.b4", "detailed", "operatedKind", "executable"],
  ["operated:create-b4-app:bin.create-b4-app", "catalog-only", "operatedKind", "executable"],
  [
    "operated:@b4run/inspector:b4Inspector.server",
    "catalog-only",
    "operatedKind",
    "operated-application",
  ],
  ["generated:b4:routes", "detailed", "surfaceKind", "generated-types"],
]

const EXPECTED_FINAL_API_ARTIFACT_POLICIES = [
  [
    "import:@b4run/sdk:./agent-protocol",
    "catalog-only",
    "typescript-runtime",
    "edge-safe",
    "dependency-free",
    "tooling",
    "supported",
    null,
  ],
  [
    "import:@b4run/sdk:./agent-protocol.schema.json",
    "catalog-only",
    "metadata",
    null,
    null,
    "tooling",
    "supported",
    null,
  ],
  [
    "import:@b4run/sdk:./agent-protocol.fixtures.json",
    "catalog-only",
    "metadata",
    null,
    null,
    "tooling",
    "supported",
    null,
  ],
  [
    "import:@b4run/config-biome:.",
    "internal",
    "config-artifact",
    null,
    null,
    "tooling",
    "supported",
    null,
  ],
  [
    "import:@b4run/config-biome:./biome",
    "internal",
    "config-artifact",
    null,
    null,
    "tooling",
    "supported",
    null,
  ],
  [
    "import:@b4run/config-typescript:.",
    "internal",
    "config-artifact",
    null,
    null,
    "tooling",
    "supported",
    null,
  ],
  [
    "import:@b4run/config-typescript:./base",
    "internal",
    "config-artifact",
    null,
    null,
    "tooling",
    "supported",
    null,
  ],
  [
    "import:@b4run/config-typescript:./library",
    "internal",
    "config-artifact",
    null,
    null,
    "tooling",
    "supported",
    null,
  ],
  [
    "import:@b4run/config-typescript:./node",
    "internal",
    "config-artifact",
    null,
    null,
    "tooling",
    "supported",
    null,
  ],
  [
    "import:@b4run/config-typescript:./nextjs",
    "internal",
    "config-artifact",
    null,
    null,
    "tooling",
    "supported",
    null,
  ],
  [
    "import:@b4run/devkit:.",
    "internal",
    "typescript-runtime",
    "node-only",
    "not-claimed",
    "internal",
    "internal",
    null,
  ],
  [
    "import:@b4run/vite-plugin:.",
    "internal",
    "typescript-runtime",
    "node-only",
    "not-claimed",
    "tooling",
    "internal",
    null,
  ],
  [
    "operated:create-b4-app:bin.create-b4-app",
    "catalog-only",
    "executable",
    "node-only",
    null,
    "tooling",
    "supported",
    "./dist/bin.js",
  ],
  [
    "operated:@b4run/inspector:b4Inspector.server",
    "catalog-only",
    "operated-application",
    "node-only",
    null,
    "tooling",
    "supported",
    ".next/standalone/packages/inspector/server.js",
  ],
]

const EXPECTED_API_REQUIRED_CONTRACT_KEYS = [
  "@b4run/langchain#.:AgentStreamChunk",
  "@b4run/langchain#.:OffloadToolOutputCtx",
  "@b4run/langchain#.:RetryOptions",
  "@b4run/langchain#.:UnwrappedToolResult",
  "@b4run/langchain#.:resolveProvider",
  "@b4run/langchain#.:withRetry",
  "@b4run/langgraph#./define-entry:defineEntry",
  "@b4run/langgraph#./route-module:GraphRouteModule",
  "@b4run/langgraph#./route-module:NormalizedRouteModule",
  "@b4run/langgraph#./route-module:RouteModule",
  "@b4run/langgraph#./route-module:WorkflowRouteModule",
  "@b4run/langgraph#./route-module:assertExactlyOneEntry",
  "@b4run/langgraph#./route-module:normalizeRouteModule",
  "@b4run/langgraph#./ui:emitToolStep",
  "@b4run/langgraph#./ui:toolStepMiddleware",
  "@b4run/langgraph#./ui:ToolStepDisplay",
  "@b4run/langgraph#./ui:ToolStepMiddlewareOptions",
  "@b4run/ag-ui#./sse:agUiContentType",
  "@b4run/ag-ui#./sse:encodeAgUiEvent",
  "@b4run/ag-ui#./client:B4HttpAgent",
  "@b4run/ag-ui#./client:B4SubmissionAcceptedError",
  "@b4run/ag-ui#.:B4_PLAN_ACTIVITY_TYPE",
  "@b4run/ag-ui#.:B4RunInput",
  "@b4run/ag-ui#.:B4PlanActivityContent",
  "@b4run/ag-ui#.:B4UsageData",
  "@b4run/ag-ui#.:RunContext",
  "@b4run/ag-ui#.:ToAguiOptions",
  "@b4run/ag-ui#.:fromRunAgentInput",
  "@b4run/ag-ui#.:toAguiEvents",
  "@b4run/cli#.:ServeRuntimeOptions",
  "@b4run/cli#.:serveRuntime",
  "@b4run/core#.:loadB4Config",
  "@b4run/core#.:resolveStateFields",
  "@b4run/evals#.:EvalCase",
  "@b4run/evals#.:EvalDefinition",
  "@b4run/evals#.:EvalReport",
  "@b4run/evals#.:RunEvalOptions",
  "@b4run/evals#.:Scorer",
  "@b4run/evals#.:defineEval",
  "@b4run/evals#.:runEval",
  "@b4run/memory#./namespace:MemoryScopeTuple",
  "@b4run/memory#./namespace:serializeNamespace",
  "@b4run/memory#./reconcile:approveWithReconcile",
  "@b4run/memory#.:BrowsePage",
  "@b4run/memory#.:BrowseQuery",
  "@b4run/memory#.:MemoryQuery",
  "@b4run/memory#.:MemoryRecord",
  "@b4run/memory#.:MemoryStore",
  "@b4run/memory-pgvector#.:PgvectorMemoryStore",
  "@b4run/memory-pgvector#.:pgvectorMemoryStore",
  "@b4run/postgres-storage#./node:NodePostgresPermissionsStoreOptions",
  "@b4run/postgres-storage#./node:NodePostgresStoreOptions",
  "@b4run/postgres-storage#./node:createPostgresPermissionsStore",
  "@b4run/postgres-storage#./node:createPostgresThreadsStore",
  "@b4run/postgres-storage#./node:postgresCheckpointer",
  "@b4run/postgres-storage#.:PostgresPermissionsStoreOptions",
  "@b4run/postgres-storage#.:PostgresStoreOptions",
  "@b4run/postgres-storage#.:createPostgresPermissionsStore",
  "@b4run/postgres-storage#.:createPostgresThreadsStore",
  "@b4run/postgres-storage#.:postgresCheckpointer",
  "@b4run/sandbox#./testing:runProviderConformance",
  "@b4run/sandbox#.:KubeAuthorizationReviewError",
  "@b4run/sandbox#.:KubernetesSandboxOptions",
  "@b4run/sandbox#.:dockerSandbox",
  "@b4run/sandbox#.:kubernetesSandbox",
  "@b4run/permissions#.:PermissionDecision",
  "@b4run/permissions#.:PermissionMode",
  "@b4run/permissions#.:PermissionsFile",
  "@b4run/permissions#.:PermissionsStore",
  "@b4run/sdk#.:AgentConfig",
  "@b4run/sdk#.:ReasoningConfig",
  "@b4run/sdk#.:OpenAIReasoningConfig",
  "@b4run/sdk#.:AnthropicReasoningConfig",
  "@b4run/sdk#.:RetryConfig",
  "@b4run/sdk#.:RouteConfig",
  "@b4run/sdk#.:agent",
  "@b4run/sdk#.:allow",
  "@b4run/sdk#.:defineMemory",
  "@b4run/sdk#.:defineMiddleware",
  "@b4run/sdk#.:isB4Agent",
  "@b4run/sdk#.:reject",
  "@b4run/sdk#.:validateModelId",
  "@b4run/sqlite-storage#.:CreateThreadInput",
  "@b4run/sqlite-storage#.:SqliteCheckpointerOptions",
  "@b4run/sqlite-storage#.:Thread",
  "@b4run/sqlite-storage#.:ThreadStatus",
  "@b4run/sqlite-storage#.:ThreadsStore",
  "@b4run/sqlite-storage#.:ThreadsStoreOptions",
  "@b4run/sqlite-storage#.:createThreadsStore",
  "@b4run/sqlite-storage#.:sqliteCheckpointer",
  "@b4run/testing#.:AgentHarness",
  "@b4run/testing#.:AgentHarnessOptions",
  "@b4run/testing#.:ScriptBuilder",
  "@b4run/testing#.:createAgentHarness",
  "@b4run/testing#.:fakeEmbedder",
  "@b4run/testing#.:loadFixtures",
  "@b4run/testing#.:runCheckpointerConformance",
  "@b4run/testing#.:runMemoryStoreConformance",
  "@b4run/testing#.:runPermissionsStoreConformance",
  "@b4run/testing#.:runThreadsStoreConformance",
  "@b4run/testing#.:writeFixtures",
  "@b4run/workspace#./node:LocalExecOptions",
  "@b4run/workspace#./node:LocalFilesystemOptions",
  "@b4run/workspace#./node:captureWorkspaceSource",
  "@b4run/workspace#./node:createSourceBundle",
  "@b4run/workspace#./node:localExec",
  "@b4run/workspace#./node:localFilesystem",
  "@b4run/workspace#./node:readSourceFile",
  "@b4run/workspace#./node:verifySourceBundle",
  "@b4run/workspace#.:BackendContext",
  "@b4run/workspace#.:ExecBackend",
  "@b4run/workspace#.:FilesystemBackend",
  "@b4run/workspace#.:WalkedEntry",
  "@b4run/workspace#.:SandboxConfig",
  "@b4run/workspace#.:SandboxHandle",
  "@b4run/workspace#.:SandboxPolicy",
  "@b4run/workspace#.:SandboxProvider",
  "@b4run/workspace#.:SandboxSecurityPolicy",
  "@b4run/workspace#.:SandboxWorkspaceReader",
  "@b4run/workspace#.:OpenWorkspaceReaderInput",
  "@b4run/workspace#.:OpenManagedWorkspaceReaderInput",
  "@b4run/workspace#.:withWorkspaceReader",
  "@b4run/workspace#.:scopedWorkspaceReader",
  "@b4run/workspace#.:SourceBundle",
  "@b4run/workspace#.:SourceFileInput",
  "@b4run/workspace#.:WorkspaceSourceDefinition",
  "@b4run/workspace#.:compose",
]

function apiArtifactAddress(artifact) {
  if (artifact.kind === "import") return `import:${artifact.packageName}:${artifact.subpath}`
  if (artifact.kind === "operated") return `operated:${artifact.packageName}:${artifact.selector}`
  return `generated:${artifact.moduleName}`
}

const DEPENDENCY_FREE_API_ADDRESSES = new Set([
  "import:@b4run/sdk:./internal/runtime-identity",
  "import:@b4run/sdk:./internal/runtime-schema",
  "import:@b4run/sdk:./agent-protocol",
  "import:@b4run/sdk:./pure",
  "import:@b4run/memory:./browse",
  "import:@b4run/workspace:.",
  "import:@b4run/langgraph:./define-entry",
  "import:@b4run/langgraph:./route-module",
])
const EDGE_SAFE_API_ADDRESSES = new Set([
  "import:@b4run/sdk:./internal/runtime-identity",
  "import:@b4run/sdk:./internal/runtime-schema",
  "import:@b4run/sdk:./agent-protocol",
  "import:@b4run/ag-ui:./copilotkit-runtime",
  "import:@b4run/sdk:.",
  "import:@b4run/sdk:./pure",
  "import:@b4run/cli:./fetch",
  "import:@b4run/core:.",
  "import:@b4run/core:./internal/permission-continuation",
  "import:@b4run/ag-ui:.",
  "import:@b4run/ag-ui:./sse",
  "import:@b4run/ag-ui:./client",
  "import:@b4run/ag-ui:./view",
  "import:@b4run/memory:./browse",
  "import:@b4run/memory:./namespace",
  "import:@b4run/memory:./reconcile",
  "import:@b4run/postgres-storage:.",
  "import:@b4run/permissions:.",
  "import:@b4run/permissions:./internal/rule-coordinator",
  "import:@b4run/workspace:.",
  "import:@b4run/langgraph:.",
  "import:@b4run/langgraph:./define-entry",
  "import:@b4run/langgraph:./route-module",
  "import:@b4run/langchain:.",
  "import:@b4run/langchain:./internal/runtime",
])

// Browser bundles only, so no edge or Node guard applies. The React CopilotKit
// connector imports CSS through CopilotKit, which plain Node cannot import. The
// Angular entries are partially compiled: Angular's linker (an Angular CLI
// build) finishes them, and a plain import throws for want of the JIT compiler.
const BROWSER_ONLY_API_ADDRESSES = new Set([
  "import:@b4run/ag-ui:./react/copilotkit",
  "import:@b4run/ag-ui:./angular",
  "import:@b4run/ag-ui:./angular/events",
  "import:@b4run/ag-ui:./angular/copilotkit",
])

function expectedApiRuntime(address) {
  if (EDGE_SAFE_API_ADDRESSES.has(address)) return "edge-safe"
  if (BROWSER_ONLY_API_ADDRESSES.has(address)) return "browser-only"
  return "node-only"
}

function expectedApiGuardIds(address) {
  if (address.startsWith("operated:")) {
    return ["node-operated-bundle", "browser-operated-negative-control"]
  }
  const expectedTuple = EXPECTED_API_ARTIFACT_POLICY_TUPLES.find(
    ([candidate]) => candidate === address,
  )
  if (!address.startsWith("import:") || expectedTuple?.[3] !== "typescript-runtime") {
    return undefined
  }
  if (EDGE_SAFE_API_ADDRESSES.has(address)) {
    return [
      "edge-import-bundle",
      ...(DEPENDENCY_FREE_API_ADDRESSES.has(address) ? ["dependency-free-import-graph"] : []),
    ]
  }
  if (BROWSER_ONLY_API_ADDRESSES.has(address)) return ["browser-import-bundle"]
  return ["node-import-bundle", "browser-import-negative-control"]
}

function tupleMismatchFields(actual, expected, fields) {
  return fields.filter(
    (_, index) => JSON.stringify(actual?.[index]) !== JSON.stringify(expected?.[index]),
  )
}

function analyzeApiReferenceRegistry({ pages = [], artifacts = [] }) {
  const analysisFailures = []
  const allowedCoverages = new Set(["detailed", "catalog-only", "internal"])
  const pageTuples = pages.map(({ label, href, surfaceName, ownerPackageNames, parent }) => [
    label,
    href,
    surfaceName,
    ownerPackageNames,
    parent?.label,
    parent?.href,
  ])
  const pageFields = [
    "label",
    "href",
    "surfaceName",
    "ownerPackageNames",
    "parent.label",
    "parent.href",
  ]
  for (
    let index = 0;
    index < Math.max(pageTuples.length, EXPECTED_API_REFERENCE_PAGE_TUPLES.length);
    index++
  ) {
    const actual = pageTuples[index]
    const expected = EXPECTED_API_REFERENCE_PAGE_TUPLES[index]
    const mismatches = tupleMismatchFields(actual, expected, pageFields)
    if (mismatches.length > 0) {
      analysisFailures.push(
        `API reference page tuple ${index + 1} (${expected?.[0] ?? actual?.[0] ?? "missing"}) mismatches ${mismatches.join(", ")}: expected ${JSON.stringify(expected ?? null)}, received ${JSON.stringify(actual ?? null)}`,
      )
    }
  }

  const labels = pages.map(({ label }) => label)
  const duplicateLabels = [...new Set(labels)].filter(
    (label) => labels.filter((candidate) => candidate === label).length > 1,
  )
  if (duplicateLabels.length > 0) {
    analysisFailures.push(`duplicate API reference page labels: ${duplicateLabels.join(", ")}`)
  }

  const artifactPolicyTuples = artifacts.map((artifact) => {
    if (!allowedCoverages.has(artifact.coverage)) {
      analysisFailures.push(`invalid coverage: ${String(artifact.coverage)}`)
    }
    const base =
      artifact.kind === "operated"
        ? [apiArtifactAddress(artifact), artifact.coverage, "operatedKind", artifact.operatedKind]
        : [apiArtifactAddress(artifact), artifact.coverage, "surfaceKind", artifact.surfaceKind]
    return [...base, artifact.runtime ?? null, artifact.purity ?? null, artifact.guardIds ?? null]
  })
  const expectedArtifactPolicyTuples = EXPECTED_API_ARTIFACT_POLICY_TUPLES.map((expected) => {
    const guardIds = expectedApiGuardIds(expected[0])
    return [
      ...expected,
      guardIds ? expectedApiRuntime(expected[0]) : null,
      DEPENDENCY_FREE_API_ADDRESSES.has(expected[0])
        ? "dependency-free"
        : guardIds && expected[0].startsWith("import:")
          ? "not-claimed"
          : null,
      guardIds ?? null,
    ]
  })
  const artifactFields = [
    "address",
    "coverage",
    "kind field",
    "surfaceKind/operatedKind",
    "runtime",
    "purity",
    "guardIds",
  ]
  for (
    let index = 0;
    index < Math.max(artifactPolicyTuples.length, expectedArtifactPolicyTuples.length);
    index++
  ) {
    const actual = artifactPolicyTuples[index]
    const expected = expectedArtifactPolicyTuples[index]
    const mismatches = tupleMismatchFields(actual, expected, artifactFields)
    if (mismatches.length > 0) {
      analysisFailures.push(
        `API artifact policy tuple ${index + 1} (${expected?.[0] ?? actual?.[0] ?? "missing"}) mismatches ${mismatches.join(", ")}: expected ${JSON.stringify(expected ?? null)}, received ${JSON.stringify(actual ?? null)}`,
      )
    }
  }

  const artifactsByAddress = new Map(
    artifacts.map((artifact) => [apiArtifactAddress(artifact), artifact]),
  )
  for (const expected of EXPECTED_FINAL_API_ARTIFACT_POLICIES) {
    const artifact = artifactsByAddress.get(expected[0])
    const actual = artifact
      ? [
          expected[0],
          artifact.coverage,
          artifact.kind === "operated" ? artifact.operatedKind : artifact.surfaceKind,
          artifact.runtime ?? null,
          artifact.purity ?? null,
          artifact.audience,
          artifact.stability,
          artifact.manifestTarget ?? null,
        ]
      : null
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      analysisFailures.push(
        `API final artifact policy tuple ${expected[0]} mismatch: expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`,
      )
    }
  }

  return { failures: analysisFailures }
}

function analyzeApiReferenceManifests({ manifests = [], artifacts = [] }) {
  const analysisFailures = []
  const manifestEntries = manifestArtifactEntries(manifests)
  const manifestByAddress = new Map(manifestEntries.map((entry) => [entry.address, entry]))
  const registryByAddress = new Map(
    artifacts
      .filter(({ kind }) => kind !== "generated")
      .map((artifact) => [apiArtifactAddress(artifact), artifact]),
  )

  for (const entry of manifestEntries) {
    const artifact = registryByAddress.get(entry.address)
    if (!artifact) {
      analysisFailures.push(`manifest address ${entry.address} is missing from ARTIFACT_REGISTRY`)
      continue
    }
    if (artifact.kind === "operated" && entry.manifestTarget !== artifact.manifestTarget) {
      analysisFailures.push(
        `manifest target for ${entry.address} is ${JSON.stringify(entry.manifestTarget)}; ARTIFACT_REGISTRY expects ${JSON.stringify(artifact.manifestTarget)}`,
      )
    }
  }

  for (const [address] of registryByAddress) {
    if (!manifestByAddress.has(address)) {
      analysisFailures.push(`manifest is missing ARTIFACT_REGISTRY address ${address}`)
    }
  }

  return { failures: analysisFailures }
}

async function readStdin() {
  let input = ""
  process.stdin.setEncoding("utf8")
  for await (const chunk of process.stdin) input += chunk
  return input
}

async function writeStdout(output) {
  await new Promise((resolveWrite, rejectWrite) => {
    process.stdout.write(output, (error) => {
      if (error) rejectWrite(error)
      else resolveWrite()
    })
  })
}

// Fixture invocations run in separate processes. Load each tool only when
// the remaining checks need it. The full check passes through every stage.
if (process.argv[2] === "--analyze-compatibility-stub") {
  const fixture = JSON.parse(process.argv[3] ?? "{}")
  process.stdout.write(`${JSON.stringify(analyzeCompatibilityStub(fixture))}\n`)
  process.exit(0)
}

if (process.argv[2] === "--analyze-api-reference-registry") {
  const fixture = JSON.parse(process.argv[3] ?? "{}")
  process.stdout.write(`${JSON.stringify(analyzeApiReferenceRegistry(fixture))}\n`)
  process.exit(0)
}

const { default: tsCompiler } = await import(
  "../packages/core/node_modules/typescript/lib/typescript.js"
)
if (process.argv[2] === "--analyze-doc-titles") {
  const fixture = JSON.parse(process.argv[3] ?? (await readStdin()))
  const analysis = Array.isArray(fixture)
    ? analyzeDocTitlesBatch(fixture)
    : analyzeDocTitles(fixture)
  await writeStdout(`${JSON.stringify(analysis)}\n`)
  process.exit(0)
}

const { analyzeApiInventoryBatch, manifestArtifactEntries, readPublicSourceInventory } =
  await import("./lib/docs-api-inventory.mjs")
if (process.argv[2] === "--analyze-api-reference-manifests") {
  const fixture = JSON.parse(process.argv[3] ?? "{}")
  process.stdout.write(`${JSON.stringify(analyzeApiReferenceManifests(fixture))}\n`)
  process.exit(0)
}

if (process.argv[2] === "--analyze-api-inventory") {
  const fixtures = JSON.parse(await readStdin())
  if (!Array.isArray(fixtures)) {
    throw new Error("--analyze-api-inventory expects one JSON fixture batch on stdin")
  }
  await new Promise((resolveWrite, rejectWrite) => {
    process.stdout.write(`${JSON.stringify(analyzeApiInventoryBatch(fixtures))}\n`, (error) => {
      if (error) rejectWrite(error)
      else resolveWrite()
    })
  })
  process.exit(0)
}

const { tsImport } = await import("tsx/esm/api")

async function analyzeDetailedApiReferences() {
  const detailedRegistry = await tsImport(
    pathToFileURL(resolve(repoRoot, "apps/web/app/components/docs/api-reference.ts")).href,
    import.meta.url,
  )
  const sourceInventory = await readPublicSourceInventory(repoRoot)
  const registeredOwnerPages = [...detailedRegistry.API_REFERENCE_PAGES]
  const ownerByPackage = new Map(
    registeredOwnerPages.flatMap((page) =>
      page.surfaceName === "b4:routes"
        ? []
        : page.ownerPackageNames.map((name) => [name, page.href]),
    ),
  )
  const artifacts = detailedRegistry.ARTIFACT_REGISTRY.flatMap((artifact) => {
    if (artifact.kind === "generated") return [artifact]
    if (
      artifact.kind !== "import" ||
      artifact.coverage !== "detailed" ||
      !ownerByPackage.has(artifact.packageName)
    ) {
      return []
    }
    return [{ ...artifact, ownerHref: ownerByPackage.get(artifact.packageName) }]
  })
  const documents = registeredOwnerPages.map(({ href }) => ({
    href,
    path: docHrefToContentPath(href),
    source: withOwnershipTables(
      readFileSync(resolve(repoRoot, docHrefToContentPath(href)), "utf8"),
    ),
  }))
  const authorityFiles = new Set(
    detailedRegistry.API_BEHAVIOR_CONTRACTS.flatMap(({ authorities }) =>
      authorities.map(({ file }) => file),
    ),
  )
  for (const file of authorityFiles) {
    if (!Object.hasOwn(sourceInventory.files, file)) {
      sourceInventory.files[file] = readFileSync(resolve(repoRoot, file), "utf8")
    }
  }
  const generatedManifest = {
    appRoot: "/fixture/app",
    routes: [
      {
        id: "/hello/[tenant]",
        pathname: "/hello/[tenant]",
        kind: "workflow",
        entryFile: "/fixture/app/hello/[tenant].ts",
        routeDir: "/fixture/app/hello/[tenant]",
        segments: [
          { kind: "static", raw: "hello" },
          { kind: "dynamic", name: "tenant", raw: "[tenant]" },
        ],
      },
    ],
  }
  const { renderB4Types } = await tsImport(
    pathToFileURL(resolve(repoRoot, "packages/core/src/typegen/render-route-types.ts")).href,
    import.meta.url,
  )
  const generatedDeclarations = renderB4Types(
    generatedManifest,
    [
      {
        pathname: "/hello/[tenant]",
        tools: [{ name: "greet", description: "Greet", inputType: "void", outputType: "string" }],
      },
    ],
    [{ pathname: "/hello/[tenant]", fields: [{ name: "status", type: '"ready"' }] }],
  )
  const [analysis] = analyzeApiInventoryBatch([
    {
      name: "foundational-api-references",
      packages: sourceInventory.packages,
      artifacts,
      documents,
      behaviorContracts: detailedRegistry.API_BEHAVIOR_CONTRACTS,
      requiredContractKeys: detailedRegistry.API_REQUIRED_CONTRACT_KEYS,
      files: sourceInventory.files,
      generatedAuthorities: [{ moduleName: "b4:routes", declarations: generatedDeclarations }],
    },
  ])
  return {
    failures: analysis.failures,
    ownerHrefs: registeredOwnerPages.map(({ href }) => href),
    artifactAddresses: artifacts.map(detailedRegistry.artifactAddressFor),
    behaviorIds: detailedRegistry.API_BEHAVIOR_CONTRACTS.map(({ id }) => id),
    contractKeys: detailedRegistry.API_REQUIRED_CONTRACT_KEYS,
  }
}

if (process.argv[2] === "--analyze-detailed-api-references") {
  const analysis = await analyzeDetailedApiReferences()
  await new Promise((resolveWrite, rejectWrite) => {
    process.stdout.write(`${JSON.stringify(analysis)}\n`, (error) => {
      if (error) rejectWrite(error)
      else resolveWrite()
    })
  })
  process.exit(0)
}

const requireFromWeb = createRequire(resolve(repoRoot, "apps/web/package.json"))
const { createProcessor } = await import(pathToFileURL(requireFromWeb.resolve("@mdx-js/mdx")).href)
const { MDX_REHYPE_PLUGINS, MDX_REMARK_PLUGINS } = await tsImport(
  pathToFileURL(resolve(repoRoot, "apps/web/lib/mdx-plugins.ts")).href,
  import.meta.url,
)
const markdownRemarkPlugins = await resolveMdxPlugins(MDX_REMARK_PLUGINS, requireFromWeb)
const markdownRehypePlugins = await resolveMdxPlugins(
  // Capture the source H1 as well. ApiPage renders that ID above the notes.
  MDX_REHYPE_PLUGINS.filter(
    ([name]) => name !== "rehype-pretty-code" && !name.endsWith("/rehype-api-notes.mjs"),
  ),
  requireFromWeb,
)
function createMarkdownAnalysisProcessor(format) {
  return createProcessor({
    format,
    remarkPlugins: markdownRemarkPlugins,
    // Syntax highlighting cannot affect heading identity and is intentionally
    // omitted from this otherwise shipped MDX/rehype-slug pipeline.
    rehypePlugins: [...markdownRehypePlugins, collectMarkdownAnalysisNodes],
  })
}

const markdownAnalysisProcessors = {
  md: createMarkdownAnalysisProcessor("md"),
  mdx: createMarkdownAnalysisProcessor("mdx"),
}

if (process.argv[2] === "--analyze-doc-link-guards") {
  const fixture = JSON.parse(process.argv[3] ?? "{}")
  process.stdout.write(
    `${JSON.stringify({
      movedViolations: movedLinkGuardViolations(
        fixture.file ?? "fixture.mdx",
        fixture.source ?? "",
        fixture.movedContracts ?? [],
      ),
      canonicalViolations: canonicalOwnerGuardViolations(
        fixture.file ?? "fixture.mdx",
        fixture.source ?? "",
        fixture.canonicalContracts ?? [],
      ),
    })}\n`,
  )
  process.exit(0)
}

if (process.argv[2] === "--analyze-maintained-heading-ids") {
  const fixture = JSON.parse(await readStdin())
  await writeStdout(
    `${JSON.stringify([
      ...maintainedHeadingIds(fixture.file ?? "fixture.mdx", fixture.source ?? ""),
    ])}\n`,
  )
  process.exit(0)
}

// Only the full repository check walks configuration types and Helm values.
const {
  isExpressionWithTypeArguments,
  isIdentifier,
  isIndexedAccessTypeNode,
  isInterfaceDeclaration,
  isIntersectionTypeNode,
  isLiteralTypeNode,
  isParenthesizedTypeNode,
  isPropertySignatureDeclaration,
  isStringLiteral,
  isTypeLiteralNode,
  isTypeReferenceNode,
  isUnionTypeNode,
} = await import("typescript/unstable/ast/is")
const { createVirtualFileSystem } = await import("typescript/unstable/fs")
const { API } = await import("typescript/unstable/sync")
const { parse: parseYaml } = await import("yaml")

const checks = [
  {
    file: "apps/web/content/docs/api/sandbox.mdx",
    patterns: ["npm install -D vitest", 'from "@b4run/sandbox/testing"'],
  },
  {
    file: "apps/web/content/docs/api/memory.mdx",
    patterns: [
      "SQLite stores memory rows (including content, data, source, and tags) as plaintext",
      "Low-level `MemoryStore` implementations can store typed procedural records",
      "the generated `remember` tool returns a not-yet-wired rejection",
      "namespace organizes records. It is not a security boundary",
    ],
  },
  {
    file: "apps/web/content/docs/api/memory-pgvector.mdx",
    patterns: [
      "Content or data updates do not recompute that embedding",
      "Both `queryEmbedding` and `embedderId` are required",
      "if (!connectionString)",
    ],
  },
  {
    file: "apps/web/content/docs/api/testing.mdx",
    patterns: [
      "With positive dimensions, inputs containing supported tokens are unit-length",
      "Empty or tokenless inputs produce a zero vector",
      "`fakeEmbedder({ dims: 0 })` produces an empty vector",
    ],
  },
  {
    file: "apps/web/content/docs/api/evals.mdx",
    patterns: [
      "counts collected stream chunks or deltas, not model-tokenizer tokens",
      "`gate.perScorer()` ignores scorers without an explicit threshold",
      "separate default bar of `0.5`",
    ],
  },
  {
    file: "apps/web/content/docs/api/permissions.mdx",
    patterns: [
      "Call and await `store.load()` before matching",
      "Every persistence operation independently reads the current authoritative file and preserves unrelated rules",
      "Reserved subagent identities match exactly rather than by prefix",
    ],
  },
  {
    file: "apps/web/content/docs/recipes/flight-planner.mdx",
    patterns: ["b4.config.ts"],
  },
  {
    file: "apps/web/content/docs/cli.mdx",
    patterns: ["b4.config.ts", "appDir"],
  },
  {
    file: "apps/web/content/docs/ag-ui.mdx",
    patterns: ["/agui/{routeId}", "@b4run/ag-ui"],
  },
]

const failures = []

const detailedApiProcess = spawnSync(
  process.execPath,
  [import.meta.filename, "--analyze-detailed-api-references"],
  { cwd: repoRoot, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
)
let detailedApiAnalysis
try {
  if (detailedApiProcess.status !== 0) {
    throw new Error(detailedApiProcess.stderr || detailedApiProcess.stdout || "subprocess failed")
  }
  detailedApiAnalysis = JSON.parse(detailedApiProcess.stdout)
} catch (error) {
  detailedApiAnalysis = {
    failures: [`Detailed API reference analysis could not run (${error.message})`],
    ownerHrefs: [],
    artifactAddresses: [],
    behaviorIds: [],
  }
}
failures.push(...detailedApiAnalysis.failures)

function walkFiles(dir, predicate, output = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const stat = statSync(full)
    if (stat.isDirectory()) {
      if (entry === "node_modules" || entry === "dist" || entry === ".next") continue
      walkFiles(full, predicate, output)
    } else if (predicate(full)) {
      output.push(full)
    }
  }
  return output
}

function relativeToRoot(filePath) {
  return filePath.replace(`${repoRoot}/`, "")
}

function isDraftBlogPost(filePath, source) {
  return filePath.includes("/apps/web/content/blog/") && /^draft:\s*true$/m.test(source)
}

function frontmatterDate(source) {
  const match = source.match(/^date:\s*([0-9]{4}-[0-9]{2}-[0-9]{2})$/m)
  return match?.[1] ?? null
}

function packageManifests() {
  const packagesDir = resolve(repoRoot, "packages")
  return readdirSync(packagesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(packagesDir, entry.name, "package.json"))
    .filter((filePath) => existsSync(filePath))
}

function docHrefToContentPath(href) {
  const slug = href.replace(/^\/docs\/?/, "")
  return slug === "recipes" || slug === "app"
    ? `apps/web/content/docs/${slug}/index.mdx`
    : `apps/web/content/docs/${slug}.mdx`
}

function docHrefToPagePath(href) {
  const slug = href.replace(/^\/docs\/?/, "")
  return `apps/web/app/docs/${slug}/page.tsx`
}

for (const check of checks) {
  const filePath = resolve(repoRoot, check.file)
  const source = readFileSync(filePath, "utf8")

  for (const pattern of check.patterns) {
    if (!source.includes(pattern)) {
      failures.push(`${check.file} is missing required docs text: ${pattern}`)
    }
  }
}

const permissionsApiSource = readFileSync(
  resolve(repoRoot, "apps/web/content/docs/api/permissions.mdx"),
  "utf8",
)
if (
  /Calling `addAllow\(\)` first can overwrite grants|Only `addAllow\(\)` persists/.test(
    permissionsApiSource,
  )
) {
  failures.push(
    "apps/web/content/docs/api/permissions.mdx must describe the authoritative coordinator writer rather than obsolete cached-write behavior",
  )
}

const gettingStartedSource = readFileSync(
  resolve(repoRoot, "apps/web/content/docs/getting-started.mdx"),
  "utf8",
)
const flightPlannerSource = readFileSync(
  resolve(repoRoot, "apps/web/content/docs/recipes/flight-planner.mdx"),
  "utf8",
)
for (const required of [
  "[Deployment Options](/docs/deployment)",
  "[Node and Docker](/docs/deployment/node)",
]) {
  if (!flightPlannerSource.includes(required)) {
    failures.push(
      `apps/web/content/docs/recipes/flight-planner.mdx is missing journey link: ${required}`,
    )
  }
}
for (const forbidden of ["## 5. Ship it", "docker run -p 8000:8000"]) {
  if (gettingStartedSource.includes(forbidden)) {
    failures.push(
      `apps/web/content/docs/getting-started.mdx retains removed shipping tutorial text: ${forbidden}`,
    )
  }
}
const gettingStartedFinalCards = gettingStartedSource.slice(
  gettingStartedSource.indexOf("## Where to go next"),
)
const gettingStartedDecisionTitles = [
  ...gettingStartedFinalCards.matchAll(/\btitle:\s*"([^"]+)"/g),
].map((match) => match[1])
const expectedGettingStartedDecisionTitles = ["Build a Flight Planner", "Tools", "Routes"]
if (
  JSON.stringify(gettingStartedDecisionTitles) !==
  JSON.stringify(expectedGettingStartedDecisionTitles)
) {
  failures.push(
    `apps/web/content/docs/getting-started.mdx final decision cards must be ${expectedGettingStartedDecisionTitles.join(", ")}; found ${gettingStartedDecisionTitles.join(", ")}`,
  )
}

const recipesOverviewSource = readFileSync(
  resolve(repoRoot, "apps/web/content/docs/recipes/index.mdx"),
  "utf8",
)
for (const heading of ["Build", "Integrate", "Test", "Deploy"]) {
  if (!recipesOverviewSource.includes(`## ${heading}`)) {
    failures.push(`apps/web/content/docs/recipes/index.mdx is missing task group: ${heading}`)
  }
}
for (const label of [
  "Add a Tool",
  "Typed State",
  "Retry Transient Model Calls",
  "Dispatch from a Route",
  "Auth Middleware",
  "Stream Output",
  "Flight Planner Web UI",
]) {
  const count = recipesOverviewSource.split(`[${label}]`).length - 1
  if (count !== 1) {
    failures.push(
      `apps/web/content/docs/recipes/index.mdx must link recipe label ${label} exactly once; found ${count}`,
    )
  }
}
for (const required of [
  "[Scenario Testing](/docs/testing)",
  "[Agent Test Harness](/docs/testing-agents)",
  "[Fixtures and Recording](/docs/testing-agents/fixtures)",
  "[Deployment Options](/docs/deployment)",
  "[Node and Docker](/docs/deployment/node)",
  "[Kubernetes](/docs/deployment/kubernetes)",
]) {
  if (!recipesOverviewSource.includes(required)) {
    failures.push(
      `apps/web/content/docs/recipes/index.mdx is missing canonical guide link: ${required}`,
    )
  }
}

const storeEndpoints = [
  "GET /store/items",
  "PUT /store/items",
  "DELETE /store/items",
  "POST /store/items/search",
  "POST /store/namespaces",
  "POST /store/items/approve",
]

const accuracyContracts = [
  {
    file: "apps/web/content/docs/memory.mdx",
    required: [
      "three memory mechanisms",
      "workspace/AGENTS.md",
      "memory.md",
      "memory.ts",
      "not a fourth memory mechanism",
      "/docs/workspace",
      "/docs/memory/long-term",
      "/docs/memory/retrieval",
      "/docs/memory/episodes",
      "/docs/memory/distillation",
      "/docs/memory/browse",
      'import { defineMemory } from "@b4run/sdk"',
      'kind: "semantic"',
      'scope: ["workspace", "route"]',
      "schema: z.object({",
      "subject: z.string()",
      "predicate: z.string()",
      "value: z.string()",
      "From this typed collection, continue with",
    ],
    forbidden: ["State is a fourth memory mechanism", "[Guide]("],
  },
  {
    file: "apps/web/content/docs/memory/long-term.mdx",
    required: [
      "# Long-term Memory",
      "generated `recall` and `remember` tools",
      "candidate",
      "resolveScope",
      "routePath",
      "appRoot",
      "receives `routePath`, `appRoot` and `principal`",
      "never falls back to the shared namespace",
      "procedural",
      "same millisecond",
      "seedMemory",
      'import { basename } from "node:path"',
      'import { serializeNamespace } from "@b4run/memory/namespace"',
      'const store = sqliteMemoryStore({ path: ":memory:" })',
      "workspace: basename(appRoot)",
      'route: "/support"',
      "unknown decision is allowed",
      "without a permissions store, the supersede is also allowed",
      "supervision affordance, not a security boundary",
      "## Write governance",
      "## Reviewing candidates",
      "## Configuration",
      "## Testing",
    ],
    forbidden: [
      "procedural writes are generated",
      'namespace: "workspace=/srv/app|route=/support"',
      "ask mode is a security boundary",
      "unknown decisions fail closed in ask mode",
    ],
  },
  {
    file: "apps/web/content/docs/memory/retrieval.mdx",
    required: [
      "# Recall and Retrieval",
      "MemoryStore.search",
      "query-less",
      "Reciprocal Rank Fusion",
      "fixed evaluation timestamp",
      "model id",
      "exact vector scan",
      "HNSW",
      "approximate candidate",
      "The `memory.ts` scope declaration chooses which dimensions exist",
      "runtime values plus `memory.resolveScope` construct the namespace",
      "receives `routePath`, `appRoot` and the request `principal`",
      "Tags are applied after the result limit",
      "Eligible tagged rows below that boundary are omitted",
      "newest token-matching rows before scoring",
      'import { openaiEmbedder } from "@b4run/langchain"',
      "const embedder = openaiEmbedder()",
      "dimensions: embedder.dims",
      "vector: { embedder }",
      "must match the embedder output dimension",
      "Browse and Manage Memory",
      "## How recall ranks",
      "## Semantic recall (opt-in)",
      "## Postgres backend (pgvector)",
    ],
    forbidden: [
      "identical order across backends",
      "The route declaration supplies the exact namespace",
      "tags are applied before the limit",
      "tag filtering exhaustively fills the requested limit",
      "`resolveScope` receives verified identity",
    ],
  },
  {
    file: "apps/web/content/docs/memory/episodes.mdx",
    required: [
      "# Episodes",
      "disabled by default",
      "30 days",
      "500",
      "failed runs",
      "settled",
      "failed",
      "parked",
      "not completed until",
      "does not embed",
      '`memory.writes: "off"` makes the recorder a no-op',
      "failed episode records currently use `toolsUsed: []`",
      '<span id="episodic-memory"></span>',
    ],
    forbidden: [
      "parked interrupts are completed runs",
      'episodes still record when `memory.writes` is `"off"`',
      "failed episodes include tools used before the error",
      "the episode recorder ignores `memory.writes`",
    ],
  },
  {
    file: "apps/web/content/docs/memory/distillation.mdx",
    required: [
      "# Distillation",
      "Nothing runs automatically",
      "b4 memory consolidate",
      "b4 memory reflect",
      "--dry-run",
      "write",
      "link",
      "watermark",
      "no-insight sentinel",
      "candidate",
      "maxRecords",
      "keyword",
      "provenance",
      "cost",
      "schedule",
      "leading namespace dimension",
      "full canonical namespace prefix",
      "rechecks those versions",
      "rolls back the entire batch",
      "partial link failure",
      "below `minBatchSize`",
      "exits non-zero",
      "manual reconciliation",
      "active memory content is sent to the configured model provider",
      "active along with its source links",
      "prompt injection",
      "rejecting every candidate insight deletes every persisted watermark",
      "repeat the model call and its cost",
      "## The two commands",
    ],
    forbidden: [
      "distillation runs automatically",
      "monitor failures and re-run safely",
      "--namespace 'route=/support'",
      "distillation is safe for sensitive data",
      "rejecting candidate insights preserves the reflection watermark",
    ],
  },
  {
    file: "apps/web/content/docs/memory/browse.mdx",
    required: [
      "# Browse and Manage Memory",
      "MemoryStore.browse",
      "MemoryStore.search",
      "authenticated",
      "authorized",
      "server-derived",
      "@b4run/memory/browse",
      "node:sqlite",
      "closed whitelist",
      "opaque",
      "query fingerprint",
      "fixed `now`",
      "same transaction snapshot",
      "exact multiple",
      "Content filters are case-insensitive",
      "SQLite's built-in `lower()` folds ASCII only",
      "non-ASCII content matching can differ from Postgres",
      "Top-level `status: []` and `kind: []` are valid and match nothing",
      "empty `in` or `notIn` filter values are invalid",
      "BrowseQueryError",
      "HTTP 400",
      "raw = await request.json()",
      "error instanceof BrowseQueryError",
      "float4",
      "no semantic ranking",
    ],
    forbidden: [
      "byte-identical",
      "B4 exposes a public memory browse HTTP endpoint",
      "Content filters have identical Unicode case-folding across SQLite and Postgres",
      "(await request.json()) as BrowseQuery",
      "invalid browse queries return HTTP 500",
      "empty top-level status and kind sets are unfiltered",
    ],
  },
  {
    file: "apps/web/content/docs/persistence.mdx",
    required: [
      "checkpoints",
      "thread metadata",
      "permission",
      "long-term memory",
      "workspace files",
      "sandbox volumes",
      "does not automatically",
      "once at Node boot",
      "does not auto-refresh",
      "application owns the refresh",
      "retention",
      "backup",
      "encryption",
      "logical revocation",
      "generation fence",
      "stale checkpoint writes",
      "durable provider teardown obligation",
      "204",
      "reconciliation",
      "idempotent retry",
      "seven days",
      "workspace inspections",
      "POST /runs/:run_id/cancel?wait=true",
      "`public` schema under the `b4` table prefix",
      "no application namespace",
      "`B4_PG_SCHEMA`",
      "`B4_PG_TABLE_PREFIX`",
      "B4_PG_SCHEMA=$VERCEL_ENV",
      "`schema` or `tablePrefix` consistently",
      "Hand-composed wiring must preserve",
    ],
    forbidden: [
      "thread deletion removes all",
      "performs best-effort checkpoint deletion",
      "generated Hono apps can safely share one database",
    ],
  },
  {
    file: "apps/web/content/docs/production-topology.mdx",
    required: [
      "process-local",
      "shared durable stores",
      "thread-aware",
      "/healthz",
      "does not prove",
      "enables ordered shutdown on SIGINT and SIGTERM",
    ],
    forbidden: [
      "HPA makes",
      "generated server handles graceful termination",
      "graceful termination is automatic",
    ],
  },
  {
    file: "apps/web/content/docs/approval-grants.mdx",
    required: [
      "metadata.b4.pending",
      "data.b4.grant",
      "input.respond",
      "pausedGeneration",
      "metadata.grant",
    ],
    forbidden: ["/pending_interrupts", "/threads/$THREAD/resume"],
  },
  {
    file: "apps/web/content/docs/permissions.mdx",
    required: [
      "POST /threads/:thread_id/commands",
      "input.respond",
      "params.responses",
      "POST /runs/:run_id/cancel",
    ],
    forbidden: ["/threads/:thread_id/resume", "event: interrupt"],
  },
  {
    file: "apps/web/content/docs/middleware.mdx",
    required: ["POST /runs/wait", "POST /threads/:thread_id/stream", "/docs/thread-access"],
    forbidden: ["/pending_interrupts", "/threads/:id/runs/"],
  },
  {
    file: "apps/web/content/docs/cli.mdx",
    required: [
      "POST /runs/wait",
      "POST /threads/:thread_id/stream",
      "metadata.b4.throughSeq",
      "POST /runs/:run_id/cancel",
    ],
    forbidden: ["/threads/:thread_id/runs/stream", "/threads/:thread_id/cancel"],
  },
  {
    file: "apps/web/content/docs/security-architecture.mdx",
    required: [
      "outer authentication",
      "tenant",
      "POST /runs/:run_id/cancel",
      "POST /threads/:thread_id/commands",
      "/store/items/approve",
      "server.agentProtocol.store.access",
      "bypass",
      "authored tools",
      "build artifact",
    ],
    forbidden: ["middleware protects every", "thread ID is an authorization"],
  },
  {
    file: "apps/web/content/docs/embedding.mdx",
    required: [
      "serveRuntime",
      "@b4run/cli/fetch",
      "@b4run/cli/runtime",
      "lower-level tooling surface",
      'app.route("/", b4App)',
      '"/my-app"',
      "/healthz",
      "/threads",
      "/agui",
      "/memory",
      "close()",
      "let handlerPromise",
      "handlerPromise ??= createRuntimeFetchHandler",
      "handlerPromise = undefined",
      "must exactly match",
      "await permissionsStore.load()",
      "type PostgresPermissionsStoreOptions,",
      "type PermissionPolicy = Required<",
      'Pick<PostgresPermissionsStoreOptions, "mode" | "config">',
      "mode: policy.mode",
      "config: policy.config",
      "used as-is",
      "does not call `load()`",
      "does not reapply sibling",
      "mode, static allow/deny policy, hydration, refresh, and disposal",
      "made ready and migrated, but it is not hydrated",
      "omits the resolved mode and config-seeded allow/deny",
      "persisted interactive grants",
      "await handler.close()",
      "await pool.end()",
      "await pool.end().catch(() => undefined)",
      "advanced lifecycle/store skeleton",
      "not a complete production edge/model host",
      "seedModelImporter",
      "seedRuntimeEnv",
      "literal provider imports",
      "generated `.b4/build/app.mjs`",
    ],
    forbidden: [
      'from "@b4run/cli/runtime"',
      "app.mount(",
      'app.route("/b4"',
      "const handler = await createRuntimeFetchHandler",
      'mode: "interactive"',
      'from "@b4run/permissions"',
      "copyable complete model host",
    ],
  },
  {
    file: "apps/web/content/docs/api.mdx",
    required: [
      "## Package and surface index",
      "## Reference conventions",
      "## @b4run/cli",
      "### @b4run/cli/fetch",
      "## @b4run/memory",
      "### @b4run/memory/browse",
    ],
    forbidden: [
      "@b4run/cli/runtime is the application embedding",
      "the handler closes injected boot stores",
      "cursor and offset cannot be combined",
      "browse is capped at 1000 rows",
      "BROWSE_MAX_LIMIT is enforced automatically",
      "@b4run/memory/browse imports node:sqlite",
      "subscribe to shutdownController",
      "Supplying both `queryEmbedding` and `embedderId` selects hybrid",
      "an omitted store fails only when an endpoint first uses that missing dependency",
      "an omitted store fails on first use",
      "memory store is always lazy",
    ],
    forbiddenRegexes: [/\bomitted store\b[^\r\n.]{0,120}\bfirst use\b/i],
  },
  {
    file: "apps/web/content/docs/recipes/typed-state.mdx",
    required: [
      "tenant: z.string()",
      "input: unknown",
      "workflow imports and parses",
      "agent-state discovery",
    ],
    forbidden: ["input: HelloInput", "[tenant] is injected from the pathname"],
  },
  {
    file: "apps/web/content/docs/recipes/stream-output.mdx",
    required: [
      'input: { messages: [{ role: "user"',
      "POST /runs/stream",
      'agent_id: "/navlog#agent"',
      'stream_mode: ["messages", "custom"]',
      'case "messages":',
      'case "end":',
      "on_disconnect",
    ],
    forbidden: ["/threads/:id/runs", 'case "chunk":'],
  },
  {
    file: "apps/web/content/docs/state.mdx",
    required: [
      'tenant: z.string().default("")',
      'import state from "./state.js"',
      "input: unknown",
      "state.parse(input)",
      "Plain workflows must parse",
      "validating `{}`",
      "rejects `{}`",
      "is skipped",
    ],
    forbidden: ["tenant: z.string(),", 'Zod-parsed default `""` is applied when caller omits it'],
  },
  {
    file: "apps/web/content/docs/testing-agents.mdx",
    required: [
      "# Agent Test Harness",
      'title="test/agent.test.ts"',
      'new URL("..", import.meta.url)',
      "await h.close()",
      "process-global",
      "/docs/testing-agents/fixtures",
      'test -z "$(git status --porcelain -- test/fixtures/)"',
    ],
    forbidden: [
      'title="src/app/chat/agent.test.ts"',
      'new URL("../..", import.meta.url)',
      "proxy-record mode",
      "git diff --exit-code test/fixtures/",
    ],
  },
  {
    file: "apps/web/content/docs/testing-agents/fixtures.mdx",
    required: [
      "# Fixtures and Recording",
      "inline",
      "committed fixture file",
      "user text",
      "turnIndex",
      "hasToolResult",
      "`userMessage` compares against the latest user message that contains text",
      "`hasToolResult` examines only messages after the latest user message",
      "Earlier turns' tool results do not make the next turn's initial model call match `hasToolResult: true`",
      "writeFixtures",
      "loadFixtures",
      "supported top-level container",
      "does not validate every fixture entry",
      "does not fall back to a provider",
      "`turnIndex` mismatch is nonfatal by default",
      "AIMOCK_STRICT_TURN_INDEX=1",
      "Do not register the same fixture file at both scopes",
      "aimock selects the first registered matching fixture",
      "persist across later `h.run()` calls until `h.reset()`",
      "record: true",
      "getRecordedFixtures()",
      "one fresh-thread first run",
      "builds each fixture's match fields from that call's own request",
      "the number of assistant messages already in the request",
      "dispatches subagents in parallel records correctly",
      "Every call in record mode goes to the upstream",
      "`getRecordedFixtures()` throws and names both turns",
      "record({ out, provider? })",
      "separate process",
      "live: true",
      "registers no fixtures",
      "OPENAI_API_KEY",
      "process.cwd()",
      "relative to the test file",
      "await h.close()",
      "process-global",
      "fixture drift",
      'test -z "$(git status --porcelain -- test/fixtures/)"',
      "Never run live mode in CI",
    ],
    forbidden: [
      "proxy-record mode",
      "every test is offline",
      "Run-scoped fixtures",
      "validates the file shape",
      "git diff --exit-code test/fixtures/",
    ],
    forbiddenRegexes: [
      /`hasToolResult`[^.\n]*\b(?:any|all|anywhere)\b[^.\n]*\b(?:thread|conversation)\b/i,
      /(?:prior|earlier)[ -]turn tool results?[^.\n]*(?<!do not )(?:make|set|keep)[^.\n]*`hasToolResult`[^.\n]*true/i,
      /^const\s+\w+\s*=\s*await createAgentHarness\(\{[^\n]*live:\s*true/m,
      /getRecordedFixtures\(\)[^.\n]*cumulative `turnIndex`/i,
      /Replay is strict/i,
    ],
    requiredRegexes: [
      /createAgentHarness\(\{\s*appRoot,\s*route:\s*["']\/chat#agent["']\s*\}\)[\s\S]{0,500}?h\.run\(\{[\s\S]{0,300}?fixtures:\s*loadFixtures\(fixturesPath\)/,
      /createAgentHarness\(\{[\s\S]{0,300}?record:\s*true[\s\S]{0,300}?\}\)[\s\S]{0,800}?await\s+h\.run\([\s\S]{0,500}?getRecordedFixtures\(\)[\s\S]{0,300}?writeFixtures\(/,
      /record\(\{\s*out:\s*["'][^"']+["'](?:,\s*provider:\s*["'][^"']+["'])?\s*\}\)/,
      /it\.skipIf\(process\.env\.CI\s*\|\|\s*!process\.env\.OPENAI_API_KEY\)\([\s\S]{0,300}?async\s*\(\)\s*=>\s*\{[\s\S]{0,500}?createAgentHarness\(\{[\s\S]{0,200}?live:\s*true/,
    ],
  },
  {
    file: "apps/web/content/docs/tools.mdx",
    required: [
      "src/tools/",
      "capability tools",
      "callable `graph` function",
      "precompiled raw LangGraph object",
      "RunnableConfig",
      "owns or imports",
      'import state from "./state.js"',
      "export async function workflow(\n  input: unknown,",
      "const parsed = state.parse(input)",
      "tenant: parsed.tenant",
      "return { ...parsed, greeting:",
    ],
    forbidden: [
      "only its own route-local `tools/*.ts`",
      "inside `workflow`/`graph` route entries",
      "Inside a `workflow` or `graph` route",
      "imports its own tools instead",
      'import type state from "./state.js"',
      "state: HelloState",
    ],
  },
  {
    file: "apps/web/content/docs/deployment.mdx",
    required: [
      "/docs/deployment/node",
      "/docs/deployment/kubernetes",
      "/docs/deployment/langsmith",
      "/docs/deployment/edge",
      "Specifying build targets replaces",
    ],
    forbidden: ["backend that does not exist yet"],
  },
  {
    file: "apps/web/content/docs/deployment/node.mdx",
    required: [
      "Node 24",
      ".b4/build/server.mjs",
      "127.0.0.1:8000:8000",
      "enables ordered shutdown on SIGINT and SIGTERM",
      "COPY . .",
      "chown -R 1000:1000 /app/.b4",
      "USER 1000:1000",
      "/app/workspace",
      "root-owned",
      "EACCES",
      "COPY --chown",
      "Create `.dockerignore` before",
      ".env.*",
      "**/node_modules",
      "Keep `.b4/build`",
      "image layer",
      "does not undo",
    ],
    forbidden: ["Node 22"],
  },
  {
    file: "apps/web/content/docs/deployment/kubernetes.mdx",
    required: [
      "liveness",
      "readinessPath",
      "/readyz",
      "b4-sandboxes",
      "serviceAccount.create=true",
      'serviceAccount.name=""',
      "shared durable stores",
      "thread-aware",
      "No orchestrator RoleBinding is needed",
      "helm get values b4-sandbox-infra --all",
      "complete intended subject list",
      "b4-sandbox-infra-rbac-values.yaml",
    ],
    forbidden: [
      "/healthz proves dependency readiness",
      "HPA makes",
      "orchestrator.subjects[0]",
      "b4-orchestrator",
      "serviceAccount.create=false",
    ],
  },
  {
    file: "apps/web/content/docs/sandbox.mdx",
    required: [
      "## Quickstart",
      "## What it is and isn't",
      "Docker reference implementation",
      "--pids-limit 512",
      "resources.timeoutMs",
      "code `124`",
      "--network none",
      "Neither the Docker nor the Kubernetes provider enforces `denylist`.",
      "including the cloud metadata endpoint `169.254.169.254`",
      "preflight?():",
      "warnings?: readonly string[]",
      "npm install @b4run/sandbox",
      'import type { SandboxHandle, SandboxPolicy } from "@b4run/sandbox"',
      "Provider retention can shorten this lifecycle",
      "sandbox-docker-e2e",
      "/docs/sandbox/kubernetes",
      "Both providers require `scope`",
      "Scope and thread ID are hashed together",
      "It is not authentication",
      "mutually untrusted workloads",
      "not automatically reattached, migrated, or deleted",
      "## Reading a thread's workspace from another process",
      'import { inspectWorkspace, withWorkspaceReader } from "@b4run/workspace"',
      "It is not an authorization boundary",
      "`ReadWriteOnce` PersistentVolumeClaim",
      "not an atomic snapshot",
    ],
    forbidden: [
      "provider: kubernetesSandbox({",
      "helm upgrade --install b4-sandbox-infra",
      // Sandbox CONTRACT types belong to `@b4run/sandbox` on this page. The
      // workspace package still owns inspection, so a bare package name is too
      // coarse a pin — it would ban the reader recipe's honest import.
      'SandboxPolicy } from "@b4run/workspace"',
      'import type { SandboxHandle, SandboxPolicy, SandboxProvider } from "@b4run/sandbox"',
      "workspace can survive idle reap, process restart, or compute replacement",
      "gives each Agent Protocol thread an isolated filesystem",
    ],
  },
  {
    file: "apps/web/content/docs/sandbox/kubernetes.mdx",
    required: [
      "# Kubernetes Sandbox",
      'namespace: "b4-sandboxes"',
      "ReadWriteOnce",
      "automountServiceAccountToken: false",
      "policy-enforcing CNI",
      "DNS remains allowed",
      'network: { mode: "allow" }',
      "cannot override",
      "PID limits",
      "node/runtime",
      "every Kubernetes API operation the provider can perform",
      "unconfirmed policy-capable CNI produces a warning",
      "every unreferenced B4.run PVC",
      "still-live thread",
      "reaper.ttlHours",
      "scheduled reaper run deletes a currently unreferenced PVC",
      "stored marker is older than `reaper.ttlHours`",
      "reattachment resets the marker only if a reaper run observes",
      "short reattachment entirely between scheduled runs",
      "after recent use",
      "starts with an empty workspace",
      "tune `reaper.ttlHours` or disable the reaper",
      "emits no per-thread NetworkPolicy",
      "does not enforce `denylist`",
      "egress is open",
      "sandbox-k8s-e2e",
      "does not test DNS or blocked egress",
      "sandbox-k8s",
      "Calico",
      "combined evidence",
      "sleep infinity",
      "POSIX `sh`",
      "`timeout` when `resources.timeoutMs` is set",
      "UID/GID",
      "/docs/deployment/kubernetes",
      "`scope` is required",
      "exact logical thread ID",
      "tenant authorization, RBAC, or namespace trust boundaries",
      "does not coordinate concurrent replicas",
    ],
    forbidden: [
      "helm install b4-app",
      "helm upgrade --install b4-app",
      "readOnlyRootFilesystem: false violates",
      "remains unreferenced longer than `reaper.ttlHours`",
      "Each conversation thread receives one keeper Pod",
    ],
  },
  {
    file: "apps/web/content/docs/configuration.mdx",
    required: [
      "# Configuration Reference",
      "/docs/persistence",
      "/docs/production-topology",
      "/docs/memory/long-term",
      "/docs/deployment",
      "/docs/sandbox",
      "reserved `tool`, `subagent` and `clientTool` keys use exact matching",
      "resource paths, bash commands, and memory scopes use prefix matching",
      "stay in memory and do not seed the runtime permissions store",
      "three explicit entries",
      "application owns the pool",
      "records an env-file path, not variable names",
      "does not distribute active-run or cancel coordination",
      "injected `sandboxManager` takes precedence over `config.sandbox`",
      "injected `memoryStore` takes precedence over `config.memory.store`",
      'dockerSandbox({ scope: "my-app", image: "node:24-slim" })',
      "npm install @b4run/postgres-storage pg",
    ],
    forbidden: [
      "b4 start loads",
      "before every CLI command and at runtime startup",
      "every commonly-used key",
      "#### Two entry points",
      "### What this does and does not run on",
      "### Storage shape and known limits",
      "b4-sandbox:latest",
    ],
  },
  {
    file: "apps/web/content/docs/deployment/langsmith.mdx",
    required: [
      'node_version: "22"',
      "Node 24",
      "does not include",
      "middleware",
      "AG-UI",
      "sandbox",
    ],
    forbidden: ["same runtime"],
  },
  {
    file: "apps/web/content/docs/deployment/edge.mdx",
    required: [
      "modules.edge.mjs",
      '"/my-app"',
      "app.route",
      "B4_E1005",
      "local workerd",
      "not a live",
      "transitive dependency",
      "`B4_E1005` checks only B4.run-known capabilities",
      "arbitrary Node built-ins",
      "not guaranteed to be free of Node built-ins",
      '```js title="host.mjs"',
      "`public` schema and the `b4` table prefix",
      "no application namespace",
      "unique `schema` or `tablePrefix`",
      "## Namespace preview and production",
      "`B4_PG_SCHEMA`",
      "`B4_PG_TABLE_PREFIX`",
      "B4_PG_SCHEMA=$VERCEL_ENV",
      "It does not fall back to `public`",
    ],
    forbidden: [
      "Nothing else is gated",
      '```ts title="host.ts"',
      "generated Hono apps can safely share one database",
    ],
  },
  {
    file: "apps/web/content/docs/recipes/auth-middleware.mdx",
    required: [
      "execution authentication",
      "route-execution requests",
      "Thread create/read/delete/state",
      "cancellation",
      "Store operations",
      "health checks",
      "outer host or reverse proxy",
      'href: "/docs/security-architecture", title: "Security Architecture"',
    ],
    forbidden: [
      "reject unauthenticated requests and pass the verified user identity to every tool call",
    ],
  },
  {
    file: "apps/web/content/docs/recipes/index.mdx",
    required: [
      "execution authentication",
      "thread management/state, cancellation, Store, and health routes",
      "outer host/proxy authentication",
    ],
    forbidden: ["short-circuit unauthorized requests"],
  },
  {
    file: "charts/b4-app/templates/NOTES.txt",
    required: [
      "helm get values b4-sandbox-infra --all",
      "complete intended subject list",
      "b4-sandbox-infra-rbac-values.yaml",
      "serviceAccount.create=true (default)",
    ],
    forbidden: [
      "orchestrator.subjects[0]",
      "same command shown above",
      "serviceAccount.create=false (default)",
    ],
  },
  {
    file: "charts/b4-sandbox-infra/README.md",
    required: [
      "complete planned subject list",
      "helm get values b4-sandbox-infra --all --output yaml",
      "preserve every existing item",
      "Helm replaces arrays",
      "never write a guessed numeric subject index",
      "--values b4-sandbox-infra-values.yaml",
      "--values b4-sandbox-infra-rbac-values.yaml",
    ],
    forbidden: ["orchestrator.subjects[0]"],
  },
  {
    file: "charts/b4-app/README.md",
    required: [
      "Scaling requirements",
      ".b4/build/server.mjs",
      "helm lint --strict",
      "returns zero with that warning",
      "helm template",
      "fails when `image.repository` is unset",
      "Create or merge a secret-safe `.dockerignore` before",
      ".env.*",
      "**/node_modules",
      ".b4/*",
      "!.b4/build/**",
      "COPY . .",
      "image layer",
      "b4-app management namespace",
      "complete intended subject list",
      "preserve every existing",
      "Helm replaces arrays",
      "helm upgrade --install b4-sandbox-infra ./charts/b4-sandbox-infra",
      "The application runs under an application-owned ServiceAccount in the `b4-app` management namespace.",
      "That ServiceAccount is bound as a cross-namespace subject to the `b4-sandbox-infra` orchestrator Role in `b4-sandboxes`.",
      "| `serviceAccount.create` | `true` | Creates an application-owned ServiceAccount in the release namespace. |",
      '| `serviceAccount.name` | `""` | Defaults to the release-scoped chart fullname (`b4-app` for the canonical release). |',
    ],
    forbidden: [
      "backend that does not exist yet",
      "until a shared threads and checkpoint backend ships",
      "langgraphjs dockerfile",
      "langgraphjs-built image",
      "image built the alternate way",
      "containerize the `langsmith` target",
      "generated Dockerfile copies only the files needed at runtime",
      "--namespace b4-sandboxes",
      "same namespace",
      "orchestrator.subjects[0]",
      "via the ServiceAccount +\nnamespace provisioned by the `b4-sandbox-infra` chart",
      "b4-orchestrator",
      "create: false` (chart default)",
    ],
  },
  {
    file: "charts/b4-app/Chart.yaml",
    required: ["application-owned ServiceAccount"],
    forbidden: ["orchestrator ServiceAccount", "langgraphjs dockerfile"],
  },
  {
    file: "charts/b4-app/values.yaml",
    required: [".b4/build/server.mjs", "https://b4.run/docs/sandbox/kubernetes"],
    forbidden: [
      "apps/web/content/docs/sandbox.mdx",
      "# /docs/sandbox/kubernetes",
      "langgraphjs dockerfile",
      "langgraphjs-built image",
      "image built the alternate way",
      "containerize the langsmith target",
    ],
  },
  {
    file: "apps/web/content/docs/dev-server.mdx",
    required: [
      "child owns the HTTP listener",
      "default SQLite",
      "parent owns the app root, watcher, session, selected port, and stable URL across restarts",
      "replacement child reloads the app and `b4.config.ts`",
      "Configuration edits take effect on that restart",
      "durable stores preserve data",
      "/docs/dev-server/agent-protocol",
      "/docs/ag-ui",
      "/docs/observability",
      "/docs/middleware",
      "/docs/security-architecture",
    ],
    forbidden: [
      "parent owns the HTTP server",
      "parent HTTP server is unaffected",
      "parent process keeps the HTTP server alive",
      "persisted-state configuration",
    ],
  },
  {
    file: "apps/web/content/docs/dev-server/agent-protocol.mdx",
    required: [
      "# Agent Protocol",
      "POST /threads",
      "GET /threads/:thread_id",
      "DELETE /threads/:thread_id",
      "POST /agents/search",
      "GET /agents/:agent_id",
      "GET /agents/:agent_id/schemas",
      "POST /threads/search",
      "PATCH /threads/:thread_id",
      "GET /threads/:thread_id/history",
      "POST /threads/:thread_id/copy",
      "POST /threads/:thread_id/commands",
      "POST /threads/:thread_id/stream",
      "POST /runs",
      "POST /runs/search",
      "POST /runs/wait",
      "POST /runs/stream",
      "GET /runs/:run_id",
      "GET /runs/:run_id/wait",
      "GET /runs/:run_id/stream",
      "POST /runs/:run_id/cancel",
      "DELETE /runs/:run_id",
      "POST /threads/:thread_id/workspace/inspect",
      "PUT /workspace/sources/:digest",
      ...storeEndpoints,
      ": ping",
      "not blanket server authentication",
      "input.respond",
      "resync_required",
      "on_disconnect",
      "metadata.b4.throughSeq",
      "b4.operationThreadId",
      "action=rollback",
      "503",
      "run.b4.store",
      "Idempotency-Key",
      "if_revision",
      "If-Match",
      "receiptRetentionMs",
      "destructive",
      "tenant authorization",
      "outer authentication",
    ],
    forbidden: [
      "POST /threads/:thread_id/runs",
      "POST /threads/:thread_id/resume",
      "GET /threads/:thread_id/events",
    ],
    forbiddenRegexes: [/\b\d+\s+(?:HTTP\s+)?endpoints\b/i],
  },
  {
    file: "apps/web/content/docs/ag-ui.mdx",
    required: [
      "POST /agui/{routeId}",
      "%2Fchat%23agent",
      "@b4run/ag-ui",
      "RunAgentInput.resume",
      "/docs/middleware",
      "/docs/security-architecture",
      "process-local",
      "run_in_flight",
      "ordinary run-slot collision",
      "resume_in_progress",
      "Agent Protocol viewer disconnects continue",
      "AG-UI viewer disconnects request cooperative Stop",
      "GET /agents/:agent_id",
      "run.b4.agui",
      "B4-Native-Thread-Id",
      "values.agui.events",
    ],
    forbidden: [
      "/docs/dev-server#ag-ui-endpoint",
      "the competing request",
      "GET /agui/",
      "/threads/:thread_id/events",
      "/threads/:thread_id/turns",
      "/threads/:thread_id/runs",
      "/threads/:thread_id/resume",
    ],
  },
  {
    file: "apps/web/content/prompts/index.ts",
    required: [
      "b4 start",
      'targets: ["node"]',
      "scenarios(",
      ".server(",
      'topic: z.string().default("")',
      'import state from "./state.js"',
      "input: unknown",
      "state.parse(input)",
      "callable \\`graph\\` function",
      "precompiled raw LangGraph object",
      "RunnableConfig",
      "owns or imports",
      "return { ...parsed, result: parsed.topic }",
    ],
    forbidden: [
      "B4 itself is not a production runtime",
      "For a \\`workflow\\` or \\`graph\\` route",
      "ctx.tools.<toolName>",
      "topic: z.string(),",
    ],
  },
  {
    file: "apps/web/app/llms.txt/route.ts",
    required: [
      "b4 start",
      "b4 inspect",
      "/runs/:run_id/cancel",
      "fetch and print an integration blueprint",
      "`b4 add`: list the blueprint catalog",
      "five phases",
      "runtime readiness",
      "middleware-bypassing management routes",
      "entire service",
    ],
    forbidden: ["Production runs on LangSmith or another runtime"],
  },
  {
    file: "apps/web/content/blueprints/retrieval/pgvector.md",
    required: [
      "callable `graph` function",
      "precompiled raw LangGraph object",
      "RunnableConfig",
      "owns or imports",
    ],
    forbidden: ["workflow and `graph` routes can call it through `ctx.tools`"],
  },
  {
    file: "apps/web/content/blueprints/retrieval/pinecone.md",
    required: [
      "callable `graph` function",
      "precompiled raw LangGraph object",
      "RunnableConfig",
      "owns or imports",
    ],
    forbidden: ["workflow and `graph` routes can call it through `ctx.tools`"],
  },
  {
    file: "apps/web/content/docs/migrating-from-langgraph.mdx",
    required: [
      "configurable.thread_id",
      "does not translate",
      "wrapper or configuration adaptation",
      "validate that target boundary",
    ],
    forbidden: [
      "the checkpointer, LangSmith — none of it changes",
      "LangSmith, the checkpointer, model providers, every LangChain package — unchanged",
      "Whatever you pass to `.compile({ checkpointer })` keeps working",
    ],
  },
  {
    file: "apps/web/content/blueprints/deploy/docker.md",
    required: [".b4/build/server.mjs", "node:24-slim"],
    forbidden: ["B4 has no standalone server", "B4's default deploy target"],
  },
  {
    file: "apps/web/app/llms-full.txt/route.ts",
    required: ["historical", "non-normative"],
    forbidden: [],
  },
]

for (const contract of accuracyContracts) {
  const filePath = resolve(repoRoot, contract.file)
  if (!existsSync(filePath)) {
    failures.push(`${contract.file} is missing`)
    continue
  }
  const source = readFileSync(filePath, "utf8")

  for (const required of contract.required) {
    if (!source.includes(required)) {
      failures.push(`${contract.file} is missing required accuracy text: ${required}`)
    }
  }

  for (const forbidden of contract.forbidden) {
    if (source.includes(forbidden)) {
      failures.push(`${contract.file} retains forbidden accuracy text: ${forbidden}`)
    }
  }

  for (const requiredRegex of contract.requiredRegexes ?? []) {
    requiredRegex.lastIndex = 0
    const containsRequiredText = requiredRegex.test(source)
    requiredRegex.lastIndex = 0
    if (!containsRequiredText) {
      failures.push(`${contract.file} is missing required accuracy pattern: ${requiredRegex}`)
    }
  }

  // Future file-specific contracts can reject non-literal prose, for example
  // forbiddenRegexes: [/\b\d+\s+(?:HTTP\s+)?endpoints\b/i] on Agent Protocol.
  for (const forbiddenRegex of contract.forbiddenRegexes ?? []) {
    forbiddenRegex.lastIndex = 0
    const retainsForbiddenText = forbiddenRegex.test(source)
    forbiddenRegex.lastIndex = 0
    if (retainsForbiddenText) {
      failures.push(`${contract.file} retains forbidden accuracy text: ${forbiddenRegex}`)
    }
  }
}

// Configuration is the public B4Config schema reference. Parse property
// signatures through TypeScript's AST rather than indentation/brace regexes:
// the source interface contains nested literals, unions, callback signatures,
// comments, and an imported SandboxConfig. The explicit path inventory makes
// every public config addition or removal an intentional documentation change.
// Callback arguments and instance interfaces are leaves: they describe values
// assigned at one config path, not additional paths an app author configures.
function collectConfigSchemaPaths({ sources, rootInterface, expandInterfaces = [rootInterface] }) {
  const sourcePaths = sources.map((_, index) => `/configuration-schema-${index}.ts`)
  const virtualFiles = Object.fromEntries(
    sourcePaths.map((sourcePath, index) => [sourcePath, sources[index]]),
  )
  virtualFiles["/tsconfig.json"] = JSON.stringify({
    compilerOptions: { noLib: true },
    files: sourcePaths,
  })

  const api = new API({ cwd: "/", fs: createVirtualFileSystem(virtualFiles) })
  let snapshot
  try {
    snapshot = api.updateSnapshot({ openProjects: ["/tsconfig.json"] })
    const interfaces = new Map()
    const expandableInterfaces = new Set(expandInterfaces)
    for (const sourcePath of sourcePaths) {
      const project = snapshot.getDefaultProjectForFile(sourcePath)
      const sourceFile = project?.program.getSourceFile(sourcePath)
      for (const statement of sourceFile?.statements ?? []) {
        if (!isInterfaceDeclaration(statement)) continue
        const declarations = interfaces.get(statement.name.text) ?? []
        declarations.push(statement)
        interfaces.set(statement.name.text, declarations)
      }
    }

    const paths = new Set()
    const propertyName = (property) => {
      const name = property.name
      return isIdentifier(name) || isStringLiteral(name) ? name.text : null
    }

    const collectMembers = (members, prefix, stack) => {
      for (const member of members) {
        if (!isPropertySignatureDeclaration(member)) continue
        const name = propertyName(member)
        if (!name) continue
        const path = prefix ? `${prefix}.${name}` : name
        paths.add(path)
        if (member.type) collectType(member.type, path, stack)
      }
    }

    const collectInterface = (name, prefix, stack) => {
      if (stack.has(name)) return
      const declarations = interfaces.get(name)
      if (!declarations) return
      const nextStack = new Set([...stack, name])
      for (const declaration of declarations) {
        for (const clause of declaration.heritageClauses ?? []) {
          for (const heritageType of clause.types) {
            if (
              isExpressionWithTypeArguments(heritageType) &&
              isIdentifier(heritageType.expression)
            ) {
              collectInterface(heritageType.expression.text, prefix, nextStack)
            }
          }
        }
        collectMembers(declaration.members, prefix, nextStack)
      }
    }

    const collectType = (type, prefix, stack) => {
      if (isTypeLiteralNode(type)) {
        collectMembers(type.members, prefix, stack)
        return
      }
      if (isUnionTypeNode(type) || isIntersectionTypeNode(type)) {
        for (const memberType of type.types) collectType(memberType, prefix, stack)
        return
      }
      if (isParenthesizedTypeNode(type)) {
        collectType(type.type, prefix, stack)
        return
      }
      if (
        isTypeReferenceNode(type) &&
        isIdentifier(type.typeName) &&
        expandableInterfaces.has(type.typeName.text)
      ) {
        collectInterface(type.typeName.text, prefix, stack)
        return
      }
      if (!isIndexedAccessTypeNode(type)) return
      if (!isTypeReferenceNode(type.objectType) || !isIdentifier(type.objectType.typeName)) return
      if (!isLiteralTypeNode(type.indexType) || !isStringLiteral(type.indexType.literal)) return

      const declarations = interfaces.get(type.objectType.typeName.text)
      const selected = declarations
        ?.flatMap((declaration) => [...declaration.members])
        .find(
          (member) =>
            isPropertySignatureDeclaration(member) &&
            propertyName(member) === type.indexType.literal.text,
        )
      if (selected?.type) collectType(selected.type, prefix, stack)
    }

    collectInterface(rootInterface, "", new Set())
    return [...paths].sort()
  } finally {
    snapshot?.dispose()
    api.close()
  }
}

const schemaTraversalProbePaths = collectConfigSchemaPaths({
  expandInterfaces: ["BaseConfig", "MergedConfig"],
  rootInterface: "MergedConfig",
  sources: [
    `
      interface BaseConfig {
        inherited?: { nested?: boolean }
      }
      interface MergedConfig extends BaseConfig {
        direct?: string
      }
      interface MergedConfig {
        merged?: number
      }
    `,
  ],
})
const expectedSchemaTraversalProbePaths = ["direct", "inherited", "inherited.nested", "merged"]
if (
  JSON.stringify(schemaTraversalProbePaths) !== JSON.stringify(expectedSchemaTraversalProbePaths)
) {
  failures.push(
    `configuration schema AST traversal lost merged or inherited properties: expected ${expectedSchemaTraversalProbePaths.join(", ")}; received ${schemaTraversalProbePaths.join(", ")}`,
  )
}

const expectedB4ConfigSchemaPaths = [
  "agentsMd",
  "agentsMd.writable",
  "appDir",
  "approvals",
  "approvals.grantRetentionMs",
  "approvals.grantStore",
  "approvals.grantTtlMs",
  "approvals.grants",
  "backends",
  "backends.exec",
  "backends.filesystem",
  "build",
  "build.targets",
  "build.vercel",
  "build.vercel.functionName",
  "build.vercel.functions",
  "build.vercel.maxDuration",
  "build.vercel.outDir",
  "build.vercel.reconcileVercelJson",
  "build.vercel.routes",
  "build.vercel.static",
  "build.vercel.static.dir",
  "build.vercel.static.spaFallback",
  "checkpointer",
  "env",
  "memory",
  "memory.distill",
  "memory.distill.consolidate",
  "memory.distill.consolidate.maxBatchSize",
  "memory.distill.consolidate.minBatchSize",
  "memory.distill.consolidate.olderThanMs",
  "memory.distill.consolidate.sourceTtlMs",
  "memory.distill.consolidate.ttlMs",
  "memory.distill.maxBatches",
  "memory.distill.model",
  "memory.distill.provider",
  "memory.distill.reflect",
  "memory.distill.reflect.maxRecords",
  "memory.distill.reflect.minNewRecords",
  "memory.distill.reflect.writes",
  "memory.distill.retry",
  "memory.distill.retry.maxAttempts",
  "memory.enabled",
  "memory.episodes",
  "memory.episodes.cap",
  "memory.episodes.embed",
  "memory.episodes.enabled",
  "memory.episodes.includeFailedRuns",
  "memory.episodes.ttlMs",
  "memory.indexMaxEntries",
  "memory.recall",
  "memory.recall.candidatePool",
  "memory.recall.recencyHalfLifeMs",
  "memory.recall.weights",
  "memory.recall.weights.confidence",
  "memory.recall.weights.recency",
  "memory.recall.weights.relevance",
  "memory.resolveScope",
  "memory.store",
  "memory.vector",
  "memory.vector.confidenceWeight",
  "memory.vector.embedder",
  "memory.vector.recencyWeight",
  "memory.vector.rrfK",
  "memory.vector.vectorK",
  "memory.vector.weights",
  "memory.vector.weights.keyword",
  "memory.vector.weights.vector",
  "memory.writes",
  "permissions",
  "permissions.allow",
  "permissions.deny",
  "permissions.mode",
  "permissions.store",
  "runtimeStorage",
  "sandbox",
  "sandbox.env",
  "sandbox.idleTimeoutMs",
  "sandbox.network",
  "sandbox.network.allowlist",
  "sandbox.network.denylist",
  "sandbox.network.mode",
  "sandbox.provider",
  "sandbox.workspace",
  "sandbox.workspaceRead",
  "sandbox.workspaceReadTimeoutMs",
  "sandbox.stagedWorkspaces",
  "sandbox.stagedWorkspaces.maxStagedBytes",
  "sandbox.stagedWorkspaces.maxUploadBytes",
  "sandbox.stagedWorkspaces.retentionMs",
  "sandbox.stagedWorkspaces.uploadTimeoutMs",
  "sandbox.resources",
  "sandbox.resources.cpus",
  "sandbox.resources.diskGb",
  "sandbox.resources.memoryMb",
  "sandbox.resources.timeoutMs",
  "sandbox.security",
  "sandbox.security.dropAllCapabilities",
  "sandbox.security.noNewPrivileges",
  "sandbox.security.pidsLimit",
  "sandbox.security.readOnlyRootFilesystem",
  "sandbox.security.runAsNonRoot",
  "sandbox.security.runAsNonRoot.gid",
  "sandbox.security.runAsNonRoot.uid",
  "sandbox.thread",
  "server",
  "server.agentProtocol",
  "server.agentProtocol.defaultAgentId",
  "server.agentProtocol.limits",
  "server.agentProtocol.limits.eventBytes",
  "server.agentProtocol.limits.inbox",
  "server.agentProtocol.limits.inbox.bytes",
  "server.agentProtocol.limits.inbox.entries",
  "server.agentProtocol.limits.inbox.textBytes",
  "server.agentProtocol.limits.pendingPrompts",
  "server.agentProtocol.limits.requestBytes",
  "server.agentProtocol.limits.snapshotBytes",
  "server.agentProtocol.limits.viewer",
  "server.agentProtocol.limits.viewer.bytes",
  "server.agentProtocol.limits.viewer.events",
  "server.agentProtocol.store",
  "server.agentProtocol.store.access",
  "server.agentProtocol.store.adapter",
  "server.agentProtocol.store.candidateWrite",
  "server.agentProtocol.store.policyVersion",
  "server.agentProtocol.store.receiptRetentionMs",
  "server.agentProtocol.store.securityDomain",
  "server.agentProtocol.webhooks",
  "server.agentProtocol.webhooks.allowPrivate",
  "server.agentProtocol.webhooks.authorize",
  "server.agentProtocol.webhooks.maxPending",
  "server.agui",
  "server.agui.clientForwardedProps",
  "server.agui.clientToolRetentionMs",
  "server.agui.clientToolStore",
  "server.agui.clientToolTtlMs",
  "server.agui.clientTools",
  "server.cors",
  "server.cors.credentials",
  "server.cors.exposeHeaders",
  "server.cors.headers",
  "server.cors.maxAgeSeconds",
  "server.cors.methods",
  "server.cors.origins",
  "summarization",
  "summarization.enabled",
  "summarization.keepRecentTurns",
  "summarization.maxTokens",
  "summarization.model",
  "summarization.summarize",
  "summarization.tokenCounter",
  "threadsStore",
  "toolOutput",
  "toolOutput.gcThrottleMs",
  "toolOutput.maxBytes",
  "toolOutput.noOffloadTools",
  "toolOutput.offloadThresholdChars",
  "toolOutput.previewLines",
  "toolOutput.ttlMs",
].sort()

const b4ConfigSchemaPaths = collectConfigSchemaPaths({
  expandInterfaces: [
    "CorsConfig",
    "B4Config",
    "SandboxConfig",
    "SandboxSecurityPolicy",
    "VercelBuildConfig",
  ],
  rootInterface: "B4Config",
  sources: [
    readFileSync(resolve(repoRoot, "packages/core/src/types.ts"), "utf8"),
    readFileSync(resolve(repoRoot, "packages/workspace/src/sandbox-types.ts"), "utf8"),
  ],
})

if (JSON.stringify(b4ConfigSchemaPaths) !== JSON.stringify(expectedB4ConfigSchemaPaths)) {
  failures.push(
    `B4Config nested schema path inventory changed: expected ${expectedB4ConfigSchemaPaths.join(", ")}; received ${b4ConfigSchemaPaths.join(", ")}`,
  )
}

const configurationMdxSource = readFileSync(
  resolve(repoRoot, "apps/web/content/docs/configuration.mdx"),
  "utf8",
)
const completeConfigurationExample =
  /## Complete annotated example[\s\S]*?```ts[^\n]*\n([\s\S]*?)```/.exec(
    configurationMdxSource,
  )?.[1] ?? ""

const keyReferenceSource = configurationMdxSource.slice(
  configurationMdxSource.indexOf("## Key reference"),
  configurationMdxSource.indexOf("## Postgres backend"),
)
const documentedConfigSchemaSource = [
  "export interface DocumentedConfig {",
  ...[...keyReferenceSource.matchAll(/```ts[^\n]*\n([\s\S]*?)```/g)].map((match) => match[1]),
  "}",
].join("\n")
const documentedConfigSchemaPaths = collectConfigSchemaPaths({
  rootInterface: "DocumentedConfig",
  sources: [documentedConfigSchemaSource],
})

if (JSON.stringify(documentedConfigSchemaPaths) !== JSON.stringify(expectedB4ConfigSchemaPaths)) {
  failures.push(
    `apps/web/content/docs/configuration.mdx nested schema paths differ from B4Config: expected ${expectedB4ConfigSchemaPaths.join(", ")}; received ${documentedConfigSchemaPaths.join(", ")}`,
  )
}

for (const field of expectedB4ConfigSchemaPaths.filter((path) => !path.includes("."))) {
  if (!configurationMdxSource.includes(`### \`${field}\``)) {
    failures.push(
      `apps/web/content/docs/configuration.mdx is missing B4Config field heading: ${field}`,
    )
  }
  if (!new RegExp(`(?:^|\\W)${field}\\s*:`).test(completeConfigurationExample)) {
    failures.push(
      `apps/web/content/docs/configuration.mdx complete example is missing B4Config field: ${field}`,
    )
  }
}

for (const requiredExampleText of [
  '//   // network: { mode: "deny", allowlist: ["10.0.0.0/8"] }, // Kubernetes CIDRs; Docker ignores it',
  "//     // runAsNonRoot: { uid: 1000, gid: 1000 },",
]) {
  if (!completeConfigurationExample.includes(requiredExampleText)) {
    failures.push(
      `apps/web/content/docs/configuration.mdx complete example is missing schema alternative: ${requiredExampleText}`,
    )
  }
}

const appChartValuesSource = readFileSync(resolve(repoRoot, "charts/b4-app/values.yaml"), "utf8")
const appChartValues = parseYaml(appChartValuesSource)
if (
  appChartValues?.serviceAccount?.create !== true ||
  appChartValues?.serviceAccount?.name !== ""
) {
  failures.push(
    'charts/b4-app/values.yaml must default serviceAccount.create=true and serviceAccount.name=""',
  )
}
if (appChartValuesSource.includes("b4-orchestrator")) {
  failures.push(
    "charts/b4-app/values.yaml must not retain the retired b4-orchestrator ServiceAccount topology",
  )
}
const sandboxInfraChartSource = readFileSync(
  resolve(repoRoot, "charts/b4-sandbox-infra/Chart.yaml"),
  "utf8",
)
const sandboxInfraChart = parseYaml(sandboxInfraChartSource)
// The documentation patch first shipped in chart 0.1.4. Version Packages bumps
// the chart patch on every release, so require a floor rather than a literal.
const SANDBOX_INFRA_DOCS_PATCH_FLOOR = [0, 1, 4]
const sandboxInfraChartVersion =
  typeof sandboxInfraChart?.version === "string" &&
  /^\d+\.\d+\.\d+$/u.test(sandboxInfraChart.version)
    ? sandboxInfraChart.version.split(".").map((part) => Number.parseInt(part, 10))
    : null
const sandboxInfraChartAtFloor =
  sandboxInfraChartVersion !== null &&
  sandboxInfraChartVersion.reduce(
    (order, part, index) =>
      order !== 0 ? order : Math.sign(part - SANDBOX_INFRA_DOCS_PATCH_FLOOR[index]),
    0,
  ) >= 0
if (!sandboxInfraChartAtFloor) {
  failures.push(
    `charts/b4-sandbox-infra/Chart.yaml must publish the documentation patch as version 0.1.4 or later; found ${sandboxInfraChart?.version ?? "missing"}`,
  )
}
const canonicalKubernetesSandboxUrl = "https://b4.run/docs/sandbox/kubernetes"
const canonicalKubernetesSandboxUrlCount =
  appChartValuesSource.split(canonicalKubernetesSandboxUrl).length - 1
if (canonicalKubernetesSandboxUrlCount !== 1) {
  failures.push(
    `charts/b4-app/values.yaml must contain the canonical Kubernetes Sandbox URL exactly once; found ${canonicalKubernetesSandboxUrlCount}`,
  )
}

// Every b4-app installation example must select the image that the guide
// built, rather than silently falling back to the chart's AppVersion. Keep the
// expected command counts exact so a new unpinned example cannot hide beside
// an older pinned one.
const helmInstallExampleContracts = [
  { file: "apps/web/content/docs/deployment/kubernetes.mdx", expectedCount: 2 },
  {
    file: "charts/b4-app/README.md",
    expectedCount: 2,
    requiredInEveryCommand: [
      "--namespace b4-app",
      "--set image.repository=ghcr.io/you/your-app",
      "--set image.tag=2026-08-10",
    ],
  },
]

for (const { file, expectedCount, requiredInEveryCommand = [] } of helmInstallExampleContracts) {
  const source = readFileSync(resolve(repoRoot, file), "utf8")
  const commands = [
    ...source.matchAll(/^helm (?:install|upgrade --install) b4-app\b[\s\S]*?(?=\n\n|```)/gm),
  ].map((match) => match[0])
  if (commands.length !== expectedCount) {
    failures.push(
      `${file} contains ${commands.length} b4-app install examples; expected exactly ${expectedCount}`,
    )
  }
  for (const [index, command] of commands.entries()) {
    if (!/--set image\.(?:tag|digest)=\S+/.test(command)) {
      failures.push(
        `${file} b4-app install example ${index + 1} does not pin image.tag or image.digest`,
      )
    }
    for (const required of requiredInEveryCommand) {
      if (!command.includes(required)) {
        failures.push(`${file} b4-app install example ${index + 1} is missing: ${required}`)
      }
    }
  }
}

const chartReadmeSource = readFileSync(resolve(repoRoot, "charts/b4-app/README.md"), "utf8")
for (const required of [
  "Create or merge a secret-safe `.dockerignore` before",
  ".env.*",
  ".git",
  "**/node_modules",
  "coverage",
  ".next",
  ".b4/*",
  "!.b4/build/**",
  "COPY . .",
  "image layer",
  "b4 check",
  "b4 build",
  "docker build -t ghcr.io/you/your-app:2026-08-10 .",
  "docker push ghcr.io/you/your-app:2026-08-10",
  "helm upgrade --install b4-sandbox-infra",
]) {
  if (!chartReadmeSource.includes(required)) {
    failures.push(`charts/b4-app/README.md copy-complete install prerequisite missing: ${required}`)
  }
}
const chartReadmeDockerignore = chartReadmeSource.indexOf(
  "Create or merge a secret-safe `.dockerignore` before",
)
const chartReadmeDockerBuild = chartReadmeSource.indexOf(
  "docker build -t ghcr.io/you/your-app:2026-08-10 .",
)
if (chartReadmeDockerignore === -1 || chartReadmeDockerignore > chartReadmeDockerBuild) {
  failures.push(
    "charts/b4-app/README.md must require its secret-safe .dockerignore before docker build",
  )
}
if (chartReadmeSource.includes("--set image.tag=latest")) {
  failures.push("charts/b4-app/README.md install examples must not use mutable image.tag=latest")
}

const kubernetesDeploymentSource = readFileSync(
  resolve(repoRoot, "apps/web/content/docs/deployment/kubernetes.mdx"),
  "utf8",
)
const canonicalAppSubjectValues = `orchestrator:
  subjects:
    - kind: ServiceAccount
      name: b4-app
      namespace: b4-app`
const infrastructureChartReadmeSource = readFileSync(
  resolve(repoRoot, "charts/b4-sandbox-infra/README.md"),
  "utf8",
)
const appChartNotesSource = readFileSync(
  resolve(repoRoot, "charts/b4-app/templates/NOTES.txt"),
  "utf8",
)
const rbacOnlyUpgradeContracts = [
  {
    file: "charts/b4-sandbox-infra/README.md",
    source: infrastructureChartReadmeSource,
  },
  {
    file: "apps/web/content/docs/deployment/kubernetes.mdx",
    source: kubernetesDeploymentSource,
  },
  {
    file: "charts/b4-app/templates/NOTES.txt",
    source: appChartNotesSource,
  },
]
const installedInfrastructureChartVersionGuard = `test -n "$INFRA_CHART_VERSION" || { printf '%s\\n' "unable to determine installed infrastructure chart version" >&2; exit 1; }`
for (const { file, source } of rbacOnlyUpgradeContracts) {
  const captureIndex = source.indexOf('INFRA_CHART_VERSION="$(helm get metadata b4-sandbox-infra')
  const guardIndex = source.indexOf(installedInfrastructureChartVersionGuard, captureIndex)
  const upgrades = [
    ...source.matchAll(/^\s*helm upgrade b4-sandbox-infra\b(?:[^\n]*\\\n)*[^\n]*/gm),
  ]
  const rbacUpgrades = upgrades
    .map((match) => ({ index: match.index, command: match[0].replaceAll(/\\\s*\n\s*/g, " ") }))
    .filter(({ command }) => command.includes("--values b4-sandbox-infra-rbac-values.yaml"))

  if (captureIndex === -1 || !source.includes(`awk '$1 == "VERSION:" { print $2 }')"`)) {
    failures.push(`${file} must capture the installed infrastructure chart VERSION table row`)
  }
  if (guardIndex === -1) {
    failures.push(
      `${file} must fail closed when the installed infrastructure chart version is empty`,
    )
  } else if (guardIndex <= captureIndex) {
    failures.push(
      `${file} must guard the installed infrastructure chart version after capturing it`,
    )
  }
  if (/^\s*test -n "\$INFRA_CHART_VERSION"\s*$/m.test(source)) {
    failures.push(`${file} must not use a non-terminating bare infrastructure chart version guard`)
  }
  if (rbacUpgrades.length !== 1) {
    failures.push(`${file} must contain exactly one RBAC-only infrastructure upgrade`)
    continue
  }
  const rbacUpgrade = rbacUpgrades[0]
  if (!rbacUpgrade?.command.includes('--version "$INFRA_CHART_VERSION"')) {
    failures.push(`${file} RBAC-only infrastructure upgrade must reuse INFRA_CHART_VERSION`)
  }
  if (rbacUpgrade === undefined || guardIndex >= rbacUpgrade.index) {
    failures.push(`${file} must guard INFRA_CHART_VERSION before the RBAC-only upgrade`)
  }
}
const standaloneValuesMarker = "For a fresh release, prepare `b4-sandbox-infra-values.yaml`"
const standaloneValuesSource = infrastructureChartReadmeSource.slice(
  infrastructureChartReadmeSource.indexOf(standaloneValuesMarker),
)
const standaloneSubjectValues = /```yaml[^\n]*\n([\s\S]*?)```/
  .exec(standaloneValuesSource)?.[1]
  .trim()
if (standaloneSubjectValues !== canonicalAppSubjectValues) {
  failures.push(
    "charts/b4-sandbox-infra/README.md fresh-release values must bind ServiceAccount b4-app from namespace b4-app",
  )
}
const initialSubjectValuesFence = `\`\`\`yaml title="b4-sandbox-infra-values.yaml"
${canonicalAppSubjectValues}
\`\`\``
const existingSubjectValuesFence = `\`\`\`yaml title="b4-sandbox-infra-rbac-values.yaml"
${canonicalAppSubjectValues}
\`\`\``
const initialSubjectValues = kubernetesDeploymentSource.indexOf(initialSubjectValuesFence)
const initialInfrastructureInstall = kubernetesDeploymentSource.indexOf(
  "helm upgrade --install b4-sandbox-infra",
)
const initialSandboxAppInstall = kubernetesDeploymentSource.indexOf(
  "helm install b4-app oci://ghcr.io/cacheplane/charts/b4-app",
)
const initialInfrastructureCommand = [
  ...kubernetesDeploymentSource.matchAll(
    /^helm upgrade --install b4-sandbox-infra\b[\s\S]*?(?=\n\n|```)/gm,
  ),
][0]?.[0]
if (initialSubjectValues === -1) {
  failures.push(
    "apps/web/content/docs/deployment/kubernetes.mdx must define the exact b4-app ServiceAccount subject before installation",
  )
}
if (!kubernetesDeploymentSource.includes(existingSubjectValuesFence)) {
  failures.push(
    "apps/web/content/docs/deployment/kubernetes.mdx existing-release values must bind ServiceAccount b4-app from namespace b4-app",
  )
}
if (!initialInfrastructureCommand?.includes("--values b4-sandbox-infra-values.yaml")) {
  failures.push(
    "apps/web/content/docs/deployment/kubernetes.mdx initial infrastructure install must apply b4-sandbox-infra-values.yaml",
  )
}
if (initialInfrastructureInstall === -1 || initialSandboxAppInstall === -1) {
  failures.push(
    "apps/web/content/docs/deployment/kubernetes.mdx must show both initial sandbox infrastructure and app installs",
  )
} else if (
  initialSubjectValues === -1 ||
  initialSubjectValues > initialInfrastructureInstall ||
  initialInfrastructureInstall > initialSandboxAppInstall
) {
  failures.push(
    "apps/web/content/docs/deployment/kubernetes.mdx must define the planned RoleBinding subject, apply it during infrastructure installation, then install the app",
  )
}
const effectiveValuesExport = kubernetesDeploymentSource.indexOf(
  "helm get values b4-sandbox-infra --all",
)
const crossNamespaceRoleBinding = kubernetesDeploymentSource.indexOf(
  "helm upgrade b4-sandbox-infra oci://ghcr.io/cacheplane/charts/b4-sandbox-infra",
  effectiveValuesExport,
)
if (effectiveValuesExport === -1 || crossNamespaceRoleBinding === -1) {
  failures.push(
    "apps/web/content/docs/deployment/kubernetes.mdx must show the effective-values cross-namespace RoleBinding update",
  )
} else if (effectiveValuesExport > crossNamespaceRoleBinding) {
  failures.push(
    "apps/web/content/docs/deployment/kubernetes.mdx must export effective values before updating the cross-namespace RoleBinding",
  )
}
for (const required of ["future ServiceAccount", "Ready-but-sandbox-broken"]) {
  if (!kubernetesDeploymentSource.includes(required)) {
    failures.push(
      `apps/web/content/docs/deployment/kubernetes.mdx cross-namespace ordering explanation missing: ${required}`,
    )
  }
}
const noSandboxInstall = [
  ...kubernetesDeploymentSource.matchAll(
    /^helm (?:install|upgrade --install) b4-app\b[\s\S]*?(?=\n\n|```)/gm,
  ),
]
  .map((match) => match[0])
  .find((command) => command.includes("--set automountServiceAccountToken=false"))

if (!noSandboxInstall) {
  failures.push(
    "apps/web/content/docs/deployment/kubernetes.mdx is missing a complete no-sandbox b4-app install with automountServiceAccountToken=false",
  )
} else {
  for (const required of [
    "--namespace my-app",
    "--set image.repository=ghcr.io/you/my-b4-app",
    "--set image.tag=2026-08-10",
  ]) {
    if (!noSandboxInstall.includes(required)) {
      failures.push(
        `apps/web/content/docs/deployment/kubernetes.mdx no-sandbox install is missing: ${required}`,
      )
    }
  }
}

// A moved section either leaves an invisible id that DocsPage forwards (see
// apps/web/app/components/docs/legacy-anchors.ts) or keeps a short, real
// section on the old page. These contracts cap the retained sections so the
// old overview cannot grow back into a second copy of the canonical guide.
const compatibilityStubContracts = [
  {
    file: "apps/web/content/docs/deployment.mdx",
    retainedHeading: "Self-hosting",
    canonicalHref: "/docs/deployment/node",
  },
  {
    file: "apps/web/content/docs/sandbox.mdx",
    retainedHeading: "Kubernetes provider",
    canonicalHref: "/docs/sandbox/kubernetes",
  },
  {
    file: "apps/web/content/docs/dev-server.mdx",
    retainedHeading: "AG-UI endpoint",
    canonicalHref: "/docs/ag-ui",
  },
  {
    file: "apps/web/content/docs/dev-server.mdx",
    retainedHeading: "Tracing",
    canonicalHref: "/docs/observability",
  },
  {
    file: "apps/web/content/docs/dev-server.mdx",
    retainedHeading: "Middleware",
    canonicalHref: "/docs/middleware",
  },
  {
    file: "apps/web/content/docs/memory.mdx",
    retainedHeading: "Updating it",
    canonicalHref: "/docs/workspace",
  },
]

for (const { file, retainedHeading, canonicalHref, maxChars = 600 } of compatibilityStubContracts) {
  const filePath = resolve(repoRoot, file)
  if (!existsSync(filePath)) {
    failures.push(`${file} is missing`)
    continue
  }

  const source = readFileSync(filePath, "utf8")
  const analysis = analyzeCompatibilityStub({
    source,
    retainedHeading,
    canonicalHref,
    maxChars,
  })
  if (!analysis.found) {
    failures.push(`${file} is missing compatibility heading: ${retainedHeading}`)
    continue
  }

  if (!analysis.hasCanonicalLink) {
    failures.push(
      `${file} compatibility heading ${retainedHeading} is missing canonical link: ${canonicalHref}`,
    )
  }
  if (analysis.exceedsMaxChars) {
    failures.push(
      `${file} compatibility heading ${retainedHeading} is ${analysis.charCount} characters (max ${maxChars})`,
    )
  }
}

// The legacy fragment map is shared with the site: DocsPage renders each
// redirecting id and forwards it, so check it against the MDX it points at.
const { LEGACY_ANCHORS, legacyRedirectsFor } = await tsImport(
  pathToFileURL(resolve(repoRoot, "apps/web/app/components/docs/legacy-anchors.ts")).href,
  import.meta.url,
)
const movedDeepLinkContracts = LEGACY_ANCHORS.map(({ legacyHref, canonicalHref }) => ({
  legacyFile: docHrefToContentPath(legacyHref.split("#")[0]),
  legacyHref,
  canonicalHref,
}))

const docsPageSource = readFileSync(
  resolve(repoRoot, "apps/web/app/components/docs/DocsPage.tsx"),
  "utf8",
)
if (!docsPageSource.includes("<LegacyAnchorRedirect redirects={legacyRedirectsFor(href)} />")) {
  failures.push(
    "apps/web/app/components/docs/DocsPage.tsx must render <LegacyAnchorRedirect redirects={legacyRedirectsFor(href)} />",
  )
}

const legacyHrefsSeen = new Set()
for (const { legacyFile, legacyHref, canonicalHref, mode } of LEGACY_ANCHORS) {
  const [legacyPath, fragment] = legacyHref.split("#")
  if (legacyHrefsSeen.has(legacyHref)) failures.push(`${legacyHref} is mapped twice`)
  legacyHrefsSeen.add(legacyHref)
  const legacyContentPath = docHrefToContentPath(legacyPath)
  if (!fragment || legacyContentPath !== `apps/web/content/docs/${legacyFile}`) {
    failures.push(`${legacyHref} is not a fragment of ${legacyFile}`)
    continue
  }
  const legacyContent = resolve(repoRoot, legacyContentPath)
  const legacyPage = resolve(repoRoot, docHrefToPagePath(legacyPath))
  if (!existsSync(legacyContent) || !existsSync(legacyPage)) {
    failures.push(`${legacyHref} has no docs page to carry its id`)
    continue
  }
  if (!readFileSync(legacyPage, "utf8").includes(`<DocsPage href="${legacyPath}"`)) {
    failures.push(`${docHrefToPagePath(legacyPath)} must render DocsPage for ${legacyPath}`)
  }
  const legacyIds = maintainedHeadingIds(legacyContentPath, readFileSync(legacyContent, "utf8"))
  const redirected = legacyRedirectsFor(legacyPath).filter(({ id }) => id === fragment)
  if (mode === "section") {
    if (!legacyIds.has(fragment)) failures.push(`${legacyHref} is missing its retained section`)
    if (redirected.length > 0) failures.push(`${legacyHref} is both a section and a redirect`)
  } else {
    // The stub heading is gone; the id lives only in LegacyAnchorRedirect.
    if (legacyIds.has(fragment)) {
      failures.push(`${legacyHref} is a redirect but ${legacyFile} still has that id`)
    }
    if (redirected.length !== 1) failures.push(`${legacyHref} is not redirected exactly once`)
  }

  const [canonicalPath, canonicalFragment] = canonicalHref.split("#")
  const canonicalContentPath = docHrefToContentPath(canonicalPath)
  const canonicalContent = resolve(repoRoot, canonicalContentPath)
  if (!existsSync(canonicalContent)) {
    failures.push(`${legacyHref} -> ${canonicalHref} has no canonical page`)
  } else if (
    canonicalFragment !== undefined &&
    !maintainedHeadingIds(canonicalContentPath, readFileSync(canonicalContent, "utf8")).has(
      canonicalFragment,
    )
  ) {
    failures.push(`${legacyHref} -> ${canonicalHref} has no such canonical heading`)
  }
  if (LEGACY_ANCHORS.some((anchor) => anchor.legacyHref === canonicalHref)) {
    failures.push(`${legacyHref} -> ${canonicalHref} points at another legacy fragment`)
  }
}

const maintainedDeepLinkFiles = [
  ...walkFiles(resolve(repoRoot, "apps/web/content/docs"), (file) => file.endsWith(".mdx")),
  ...walkFiles(resolve(repoRoot, "packages"), (file) => basename(file) === "README.md"),
  ...walkFiles(resolve(repoRoot, "examples"), (file) => basename(file) === "README.md"),
]
for (const filePath of maintainedDeepLinkFiles) {
  const source = readFileSync(filePath, "utf8")
  failures.push(
    ...movedLinkGuardViolations(relativeToRoot(filePath), source, movedDeepLinkContracts).map(
      (violation) => `${violation} links a moved compatibility anchor`,
    ),
  )
}

function normalizeMaintainedDocsDestination(destination) {
  const [path] = destination.split("#")
  if (path === "/docs" || path?.startsWith("/docs/")) return destination
  try {
    const url = new URL(destination)
    if (
      url.protocol === "https:" &&
      url.hostname === "b4.run" &&
      (url.pathname === "/docs" || url.pathname.startsWith("/docs/"))
    ) {
      return `${url.pathname}${url.hash}`
    }
  } catch {
    // Relative non-doc links are outside the maintained docs topology.
  }
  return null
}

const canonicalOwnerContracts = [
  {
    file: "apps/web/content/docs/agents.mdx",
    heading: "Streaming",
    required: ["/docs/dev-server/agent-protocol"],
  },
  ...[
    "apps/web/content/docs/cli.mdx",
    "apps/web/content/docs/middleware.mdx",
    "apps/web/content/docs/mental-model.mdx",
    "apps/web/content/docs/observability.mdx",
    "apps/web/content/docs/planning.mdx",
    "apps/web/content/docs/recipes/dispatch-from-route.mdx",
    "apps/web/content/docs/recipes/stream-output.mdx",
    "apps/web/content/docs/subagents.mdx",
  ].map((file) => ({
    file,
    heading: "Related",
    required: ["/docs/dev-server/agent-protocol"],
  })),
  {
    file: "apps/web/content/docs/cli.mdx",
    heading: "b4 dev",
    required: ["/docs/dev-server/agent-protocol"],
  },
  {
    file: "apps/web/content/docs/observability.mdx",
    heading: "Live SSE streaming (no account required)",
    required: ["/docs/dev-server/agent-protocol"],
  },
  {
    file: "apps/web/content/docs/routes.mdx",
    heading: "Running a route",
    required: ["/docs/dev-server/agent-protocol"],
  },
  {
    file: "packages/ag-ui/README.md",
    heading: "@b4run/ag-ui",
    required: ["/docs/ag-ui", "/docs/dev-server/agent-protocol"],
  },
  ...["b4 memory", "b4 inspect"].map((heading) => ({
    file: "apps/web/content/docs/cli.mdx",
    heading,
    required: ["/docs/memory/browse"],
  })),
  ...["Inspector", "Related"].map((heading) => ({
    file: "apps/web/content/docs/inspector.mdx",
    heading,
    required: ["/docs/memory/browse"],
  })),
  {
    file: "apps/web/content/docs/configuration.mdx",
    heading: "memory",
    required: [
      "/docs/memory/long-term",
      "/docs/memory/retrieval",
      "/docs/memory/episodes",
      "/docs/memory/distillation",
    ],
  },
  {
    file: "packages/memory-pgvector/README.md",
    heading: "@b4run/memory-pgvector",
    required: ["/docs/memory/retrieval"],
  },
  {
    file: "apps/web/content/docs/permissions.mdx",
    heading: 'Memory write approval (writes: "ask")',
    required: ["/docs/memory/long-term"],
  },
  {
    file: "apps/web/content/docs/recipes/flight-planner-web-ui.mdx",
    heading: "Related",
    required: ["/docs/memory/long-term"],
  },
  ...["Execution: replay vs live", "Related"].map((heading) => ({
    file: "apps/web/content/docs/evals.mdx",
    heading,
    required: ["/docs/testing-agents/fixtures"],
  })),
  {
    file: "apps/web/content/docs/testing.mdx",
    heading: "Related",
    required: ["/docs/testing-agents/fixtures"],
  },
  {
    file: "packages/evals/README.md",
    heading: "@b4run/evals",
    required: ["/docs/testing-agents/fixtures"],
  },
  {
    file: "apps/web/content/docs/api.mdx",
    heading: "Memory",
    required: ["/docs/memory/long-term"],
  },
  {
    file: "apps/web/content/docs/api.mdx",
    heading: "@b4run/testing",
    required: ["/docs/testing-agents/fixtures"],
  },
  {
    file: "apps/web/content/docs/access-control.mdx",
    heading: "Execution sandbox",
    required: ["/docs/sandbox/kubernetes"],
  },
  {
    file: "apps/web/content/docs/recipes/auth-middleware.mdx",
    heading: "Related",
    required: ["/docs/middleware"],
  },
]

for (const { file, heading, required } of canonicalOwnerContracts) {
  failures.push(
    ...canonicalOwnerGuardViolations(file, readFileSync(resolve(repoRoot, file), "utf8"), [
      { heading, required },
    ]).map((violation) => `${file} ${violation}`),
  )
}

const docsContentForLinkValidation = resolve(repoRoot, "apps/web/content/docs")
const maintainedDocsPages = new Map(
  walkFiles(docsContentForLinkValidation, (file) => file.endsWith(".mdx")).map((file) => {
    const relativePath = relative(docsContentForLinkValidation, file).replaceAll("\\", "/")
    const route = relativePath.endsWith("/index.mdx")
      ? `/docs/${relativePath.slice(0, -"/index.mdx".length)}`
      : `/docs/${relativePath.slice(0, -".mdx".length)}`
    const source = readFileSync(file, "utf8")
    const relativeFile = relativeToRoot(file)
    const ids = maintainedHeadingIds(relativeFile, source, (id) =>
      failures.push(`${relativeFile} has duplicate id ${id}`),
    )
    return [route, ids]
  }),
)

const maintainedReadmeFiles = [
  ...walkFiles(resolve(repoRoot, "packages"), (file) => basename(file) === "README.md"),
  ...walkFiles(resolve(repoRoot, "examples"), (file) => basename(file) === "README.md"),
]
for (const filePath of maintainedReadmeFiles) {
  for (const destination of linkDestinations(readFileSync(filePath, "utf8"))) {
    const normalized = normalizeMaintainedDocsDestination(destination)
    if (!normalized) continue
    const [path, fragment] = normalized.split("#")
    const ids = maintainedDocsPages.get(path)
    if (!ids) {
      failures.push(`${relativeToRoot(filePath)} links missing docs page ${normalized}`)
    } else if (fragment && !ids.has(fragment)) {
      failures.push(`${relativeToRoot(filePath)} links missing docs heading ${normalized}`)
    }
  }
}

// Current scaffold CTAs must include both the package tag and a target directory.
// Keep this scoped to surfaces that present a scaffold CTA. The header bar leads
// with the app download and shows no command, so only the mobile menu and the
// blog's closing call to action carry it. The root social card carries the brand
// headline; it no longer presents an installation command.
const targetBearingCtaFiles = [
  "apps/web/app/components/MobileMenu.tsx",
  "apps/web/app/components/blog/BlogCta.tsx",
]
const canonicalScaffoldCommand = "npm create b4-app@latest my-agent"
const targetlessScaffoldCommand = /\b(?:npm|pnpm) create b4-app(?!@latest my-agent)\b/

for (const file of targetBearingCtaFiles) {
  const source = readFileSync(resolve(repoRoot, file), "utf8")
  if (!source.includes(canonicalScaffoldCommand)) {
    failures.push(`${file} is missing the canonical target-bearing scaffold command`)
  }
  if (targetlessScaffoldCommand.test(source)) {
    failures.push(`${file} retains a targetless scaffold command`)
  }
}

// Scenario examples in current docs must use the typed builder API. Historical
// blog posts are intentionally outside this contract and remain non-normative.
const normativeScenarioFiles = [
  ...walkFiles(resolve(repoRoot, "apps/web/content/docs"), (file) => file.endsWith(".mdx")),
  resolve(repoRoot, "apps/web/content/prompts/index.ts"),
]
const legacyScenarioPatterns = [
  {
    pattern: /\brun\.url\b/,
    message: "uses legacy per-scenario run.url configuration",
  },
  {
    pattern: /\brun:\s*\{\s*url\b/,
    message: "uses a legacy raw scenario run.url object",
  },
  {
    pattern: /export\s+default\s+\[/,
    message: "default-exports a raw scenario array instead of scenarios(...) builder chains",
  },
  {
    pattern: /per-scenario tool mocking is not supported/i,
    message: "claims per-scenario tool mocking is unsupported",
  },
]

for (const filePath of normativeScenarioFiles) {
  const source = readFileSync(filePath, "utf8")
  for (const { pattern, message } of legacyScenarioPatterns) {
    if (pattern.test(source)) {
      failures.push(`${relativeToRoot(filePath)} ${message}`)
    }
  }
}

// Docs topology check — nav, authored MDX, and app wrappers must describe the
// same route set. Link targets and fragments are validated by the web MDX tests.
const docsNavPath = resolve(repoRoot, "apps/web/app/components/docs/nav.ts")
const docsNav = readFileSync(docsNavPath, "utf8")
const apiReferenceRegistryPath = resolve(repoRoot, "apps/web/app/components/docs/api-reference.ts")
const apiReferencePagesPath = resolve(
  repoRoot,
  "apps/web/app/components/docs/api-reference-pages.ts",
)
const apiReferenceRegistry = await Promise.all([
  tsImport(pathToFileURL(apiReferenceRegistryPath).href, import.meta.url),
  tsImport(pathToFileURL(apiReferencePagesPath).href, import.meta.url),
])
  .then(([registry, pages]) => ({ ...registry, ...pages }))
  .catch((error) => {
    failures.push(
      `API reference registries could not be loaded from apps/web/app/components/docs (${error.message})`,
    )
    return null
  })
const navDocEntries = [
  ...docsNav.matchAll(/^\s*\{\s*label:\s*"([^"]+)",\s*href:\s*"((?:\/docs\/)[^"]+)"\s*\},?\s*$/gm),
].map((match) => ({ label: match[1], href: match[2] }))
const expectedNavDocEntries = [
  { label: "Getting Started", href: "/docs/getting-started" },
  { label: "Mental Model", href: "/docs/mental-model" },
  { label: "Migrating from LangGraph", href: "/docs/migrating-from-langgraph" },
  { label: "Routes", href: "/docs/routes" },
  { label: "Agents", href: "/docs/agents" },
  { label: "Tools", href: "/docs/tools" },
  { label: "State", href: "/docs/state" },
  { label: "Workspace Filesystem", href: "/docs/workspace" },
  { label: "Middleware", href: "/docs/middleware" },
  { label: "Dev Server", href: "/docs/dev-server" },
  { label: "Planning", href: "/docs/planning" },
  { label: "Skills", href: "/docs/skills" },
  { label: "Subagents", href: "/docs/subagents" },
  { label: "Context Management", href: "/docs/context-management" },
  { label: "Reasoning", href: "/docs/reasoning-effort" },
  { label: "Retry", href: "/docs/retry" },
  { label: "Memory", href: "/docs/memory" },
  { label: "Long-term Memory", href: "/docs/memory/long-term" },
  { label: "Recall and Retrieval", href: "/docs/memory/retrieval" },
  { label: "Episodes", href: "/docs/memory/episodes" },
  { label: "Distillation", href: "/docs/memory/distillation" },
  { label: "Browse and Manage Memory", href: "/docs/memory/browse" },
  { label: "Agent Protocol", href: "/docs/dev-server/agent-protocol" },
  { label: "AG-UI and Web Clients", href: "/docs/ag-ui" },
  { label: "Embed the Runtime", href: "/docs/embedding" },
  { label: "Testing Overview", href: "/docs/testing-overview" },
  { label: "Scenario Testing", href: "/docs/testing" },
  { label: "Agent Test Harness", href: "/docs/testing-agents" },
  { label: "Fixtures and Recording", href: "/docs/testing-agents/fixtures" },
  { label: "Evals", href: "/docs/evals" },
  { label: "Security Architecture", href: "/docs/security-architecture" },
  { label: "Thread Access", href: "/docs/thread-access" },
  { label: "Access Control", href: "/docs/access-control" },
  { label: "Permissions", href: "/docs/permissions" },
  { label: "Approval Grants", href: "/docs/approval-grants" },
  { label: "Execution Sandbox", href: "/docs/sandbox" },
  { label: "Kubernetes Sandbox", href: "/docs/sandbox/kubernetes" },
  { label: "Deployment Options", href: "/docs/deployment" },
  { label: "Node and Docker", href: "/docs/deployment/node" },
  { label: "Kubernetes", href: "/docs/deployment/kubernetes" },
  { label: "Vercel", href: "/docs/deployment/vercel" },
  { label: "Edge and Hono", href: "/docs/deployment/edge" },
  { label: "LangSmith", href: "/docs/deployment/langsmith" },
  { label: "Persistence and Tenancy", href: "/docs/persistence" },
  { label: "Production Topology", href: "/docs/production-topology" },
  { label: "Observability", href: "/docs/observability" },
  { label: "Inspector", href: "/docs/inspector" },
  { label: "Troubleshooting", href: "/docs/troubleshooting" },
  { label: "Upgrading", href: "/docs/upgrading" },
  { label: "Recipes Overview", href: "/docs/recipes" },
  { label: "Add a Tool", href: "/docs/recipes/add-a-tool" },
  { label: "Typed State", href: "/docs/recipes/typed-state" },
  { label: "Auth Middleware", href: "/docs/recipes/auth-middleware" },
  { label: "Stream Output", href: "/docs/recipes/stream-output" },
  { label: "Retry Transient Model Calls", href: "/docs/recipes/retry-flaky-tools" },
  { label: "Dispatch from a Route", href: "/docs/recipes/dispatch-from-route" },
  { label: "Navlog Example App", href: "/docs/recipes/navlog" },
  { label: "Software Factory Example", href: "/docs/recipes/software-factory" },
  { label: "Build a Flight Planner", href: "/docs/recipes/flight-planner" },
  { label: "Flight Planner Web UI", href: "/docs/recipes/flight-planner-web-ui" },
  { label: "Blueprints", href: "/docs/blueprints" },
  { label: "Configuration Reference", href: "/docs/configuration" },
  { label: "CLI Reference", href: "/docs/cli" },
  { label: "API Reference", href: "/docs/api" },
  { label: "Error Codes", href: "/docs/errors" },
  { label: "FAQ", href: "/docs/faq" },
]

if (!/export const DOCS_PAGES[^=]*=\s*DOCS_NAV\.flatMap\(/s.test(docsNav)) {
  failures.push("DOCS_PAGES must derive its reading order directly from DOCS_NAV")
}
if (
  !/export const ALL_DOCS_PAGES[^=]*=\s*\[\s*\.\.\.DOCS_PAGES,\s*\.\.\.APP_DOCS_PAGES,?\s*\]\.flatMap\(/s.test(
    docsNav,
  )
) {
  failures.push("ALL_DOCS_PAGES must derive from DOCS_PAGES and insert hidden reference leaves")
}
if (
  !/page\.href\s*===\s*"\/docs\/api"\s*\?\s*\[page,\s*\.\.\.API_REFERENCE_PAGES\]\s*:\s*\[page\]/s.test(
    docsNav,
  )
) {
  failures.push("ALL_DOCS_PAGES must insert API_REFERENCE_PAGES immediately after /docs/api")
}

const frameworkNavDocEntries = navDocEntries.filter(
  ({ href }) => href !== "/docs/app" && !href.startsWith("/docs/app/"),
)
if (frameworkNavDocEntries.length !== expectedNavDocEntries.length) {
  failures.push(
    `DOCS_NAV registry has ${frameworkNavDocEntries.length} rows; expected exactly ${expectedNavDocEntries.length}`,
  )
}

const firstNavRegistryMismatch = Array.from(
  { length: Math.max(frameworkNavDocEntries.length, expectedNavDocEntries.length) },
  (_, index) => index,
).find((index) => {
  const actual = frameworkNavDocEntries[index]
  const expected = expectedNavDocEntries[index]
  return actual?.label !== expected?.label || actual?.href !== expected?.href
})

if (firstNavRegistryMismatch !== undefined) {
  failures.push(
    `DOCS_NAV registry row ${firstNavRegistryMismatch + 1} mismatch: expected ${JSON.stringify(expectedNavDocEntries[firstNavRegistryMismatch] ?? null)}, received ${JSON.stringify(frameworkNavDocEntries[firstNavRegistryMismatch] ?? null)}`,
  )
}

const { readPublicPackages } = await import("./lib/published-artifacts.mjs")
const publicPackages = await readPublicPackages(repoRoot)
const publicPackageNames = publicPackages.map(({ packageJson }) => packageJson.name)
let publicPackageTiers
try {
  publicPackageTiers = resolvePublicPackageTiers(publicPackageNames)
} catch (error) {
  failures.push(`Public package README inventory: ${error.message}`)
}

failures.push(
  ...validateRootReadme(readFileSync(resolve(repoRoot, "README.md"), "utf8")).map(
    (failure) => `README.md: ${failure}`,
  ),
)

if (publicPackageTiers) {
  for (const { dir, packageJson } of publicPackages) {
    const readmePath = relative(repoRoot, resolve(dir, "README.md"))
    try {
      const readme = readFileSync(resolve(dir, "README.md"), "utf8")
      failures.push(
        ...validatePackageReadme({
          tier: publicPackageTiers[packageJson.name],
          manifest: packageJson,
          readme,
        }).map((failure) => `${readmePath}: ${failure}`),
      )
    } catch (error) {
      failures.push(`${readmePath}: unable to validate README (${error.message})`)
    }
  }
}

if (apiReferenceRegistry) {
  const { API_REFERENCE_PAGES, ARTIFACT_REGISTRY, PACKAGE_CATALOG } = apiReferenceRegistry
  failures.push(
    ...analyzeApiReferenceRegistry({
      pages: API_REFERENCE_PAGES,
      artifacts: ARTIFACT_REGISTRY,
    }).failures,
  )

  const apiHubIndex = navDocEntries.findIndex(({ href }) => href === "/docs/api")
  const expectedAllDocsPages = [
    ...navDocEntries.slice(0, apiHubIndex + 1),
    ...API_REFERENCE_PAGES,
    ...navDocEntries.slice(apiHubIndex + 1),
  ]
  const expectedAllDocsPageCount = navDocEntries.length + API_REFERENCE_PAGES.length
  // expectedNavDocEntries above pins the journey pages by name and order, so
  // the only count worth checking is that the API leaves spliced in cleanly.
  if (expectedAllDocsPages.length !== expectedAllDocsPageCount) {
    failures.push(
      `Docs page registries must retain every journey page plus every registered API reference leaf; received ${navDocEntries.length} journey pages, ${API_REFERENCE_PAGES.length} reference leaves, and ${expectedAllDocsPages.length} total pages`,
    )
  }
  const navModule = await tsImport(pathToFileURL(docsNavPath).href, import.meta.url).catch(
    (error) => {
      failures.push(`Docs registries could not be runtime-loaded (${error.message})`)
      return null
    },
  )
  const runtimeAllDocsPages = navModule?.ALL_DOCS_PAGES
  const runtimeAllDocsPageRows = Array.isArray(runtimeAllDocsPages)
    ? runtimeAllDocsPages.map((page) =>
        page && typeof page === "object"
          ? { label: page.label, href: page.href }
          : { label: undefined, href: undefined },
      )
    : null
  if (
    runtimeAllDocsPageRows === null ||
    JSON.stringify(runtimeAllDocsPageRows) !==
      JSON.stringify(expectedAllDocsPages.map(({ label, href }) => ({ label, href })))
  ) {
    failures.push(
      "ALL_DOCS_PAGES must exactly equal journey pages plus API leaves in registry order",
    )
  }

  const expectedDetailedOwnerHrefs = API_REFERENCE_PAGES.map(({ href }) => href)
  const expectedDetailedArtifactAddresses = ARTIFACT_REGISTRY.filter(
    (artifact) =>
      artifact.kind === "generated" ||
      (artifact.kind === "import" && artifact.coverage === "detailed"),
  ).map(apiReferenceRegistry.artifactAddressFor)
  const expectedBehaviorIds = apiReferenceRegistry.API_BEHAVIOR_CONTRACTS.map(({ id }) => id)
  const expectedContractKeys = apiReferenceRegistry.API_REQUIRED_CONTRACT_KEYS
  if (
    JSON.stringify(expectedContractKeys) !== JSON.stringify(EXPECTED_API_REQUIRED_CONTRACT_KEYS)
  ) {
    failures.push("API_REQUIRED_CONTRACT_KEYS must match the frozen high-value contract baseline")
  }
  if (
    JSON.stringify(detailedApiAnalysis.ownerHrefs) !== JSON.stringify(expectedDetailedOwnerHrefs) ||
    JSON.stringify(detailedApiAnalysis.artifactAddresses) !==
      JSON.stringify(expectedDetailedArtifactAddresses) ||
    JSON.stringify(detailedApiAnalysis.behaviorIds) !== JSON.stringify(expectedBehaviorIds) ||
    JSON.stringify(detailedApiAnalysis.contractKeys) !== JSON.stringify(expectedContractKeys)
  ) {
    failures.push(
      "Detailed API analysis must cover every exact owner, detailed import artifact, generated surface, behavior contract, and required signature contract",
    )
  }

  const unpairedApiReferencePages = API_REFERENCE_PAGES.filter(({ href }) => {
    const slug = href.slice("/docs/".length)
    return (
      !existsSync(resolve(repoRoot, "apps/web/content/docs", `${slug}.mdx`)) ||
      !existsSync(resolve(repoRoot, "apps/web/app/docs", slug, "page.tsx"))
    )
  })
  if (unpairedApiReferencePages.length > 0) {
    failures.push(
      `Every registered API reference leaf must have paired MDX and wrapper sources: ${unpairedApiReferencePages.map(({ href }) => href).join(", ")}`,
    )
  }

  const artifactAddresses = ARTIFACT_REGISTRY.map(apiReferenceRegistry.artifactAddressFor)
  if (ARTIFACT_REGISTRY.length !== 67 || new Set(artifactAddresses).size !== 67) {
    failures.push("ARTIFACT_REGISTRY must contain exactly 67 unique artifact addresses")
  }
  const importCount = ARTIFACT_REGISTRY.filter(({ kind }) => kind === "import").length
  const operatedCount = ARTIFACT_REGISTRY.filter(({ kind }) => kind === "operated").length
  const generatedCount = ARTIFACT_REGISTRY.filter(({ kind }) => kind === "generated").length
  if (importCount !== 63 || operatedCount !== 3 || generatedCount !== 1) {
    failures.push(
      `ARTIFACT_REGISTRY must contain 63 imports, 3 operated artifacts, and 1 generated artifact; received ${importCount}, ${operatedCount}, and ${generatedCount}`,
    )
  }
  const invalidApplicationRecommendations = ARTIFACT_REGISTRY.filter(
    ({ coverage, audience }) =>
      (coverage === "catalog-only" || coverage === "internal") && audience === "application",
  )
  if (invalidApplicationRecommendations.length > 0) {
    failures.push("Catalog-only and internal artifacts cannot recommend an application audience")
  }

  try {
    apiReferenceRegistry.validateApiReferenceRegistries({
      pages: API_REFERENCE_PAGES,
      artifacts: ARTIFACT_REGISTRY,
      packages: PACKAGE_CATALOG,
    })
  } catch (error) {
    failures.push(`API reference registries violate their closed schemas (${error.message})`)
  }

  failures.push(
    ...analyzeApiReferenceManifests({
      manifests: publicPackages.map(({ packageJson }) => packageJson),
      artifacts: ARTIFACT_REGISTRY,
    }).failures,
  )
  const catalogPackageNames = PACKAGE_CATALOG.map(({ packageName }) => packageName)
  if (
    catalogPackageNames.length !== 21 ||
    JSON.stringify([...catalogPackageNames].sort()) !==
      JSON.stringify([...publicPackageNames].sort())
  ) {
    failures.push("PACKAGE_CATALOG must match readPublicPackages() bidirectionally with 21 records")
  }

  const artifactAddressesByPackage = new Map()
  for (const artifact of ARTIFACT_REGISTRY) {
    if (artifact.kind === "generated") continue
    const addresses = artifactAddressesByPackage.get(artifact.packageName) ?? []
    addresses.push(apiReferenceRegistry.artifactAddressFor(artifact))
    artifactAddressesByPackage.set(artifact.packageName, addresses)
  }
  for (const entry of PACKAGE_CATALOG) {
    const expectedAddresses = artifactAddressesByPackage.get(entry.packageName) ?? []
    if (
      JSON.stringify([...entry.artifactAddresses].sort()) !==
      JSON.stringify([...expectedAddresses].sort())
    ) {
      failures.push(`${entry.packageName} has incomplete or foreign artifactAddresses`)
    }
  }

  const referenceDestinationByPackage = new Map(
    API_REFERENCE_PAGES.flatMap((page) =>
      page.surfaceName === "b4:routes"
        ? []
        : page.ownerPackageNames.map((packageName) => [packageName, page.href]),
    ),
  )
  const catalogDestinations = new Map([
    ["@b4run/config-biome", "/docs/api#b4runconfig-biome"],
    ["@b4run/config-typescript", "/docs/api#b4runconfig-typescript"],
    ["@b4run/devkit", "/docs/api#b4rundevkit"],
    ["@b4run/inspector", "/docs/api#b4runinspector"],
    ["@b4run/vite-plugin", "/docs/api#b4runvite-plugin"],
    ["create-b4-app", "/docs/api#create-b4-app"],
  ])
  for (const entry of PACKAGE_CATALOG) {
    const expectedDestination =
      referenceDestinationByPackage.get(entry.packageName) ??
      catalogDestinations.get(entry.packageName)
    if (entry.canonicalReferenceDestination !== expectedDestination) {
      failures.push(
        `${entry.packageName} canonical reference destination must be ${expectedDestination}`,
      )
    }
  }

  const apiHubFile = "apps/web/content/docs/api.mdx"
  const apiHubSource = readFileSync(resolve(repoRoot, apiHubFile), "utf8")
  const catalogRange = markdownSectionRange(
    apiHubFile,
    apiHubSource,
    ({ text }) => text === "Package and surface index",
  )
  const artifactByAddress = new Map(
    ARTIFACT_REGISTRY.map((artifact) => [
      apiReferenceRegistry.artifactAddressFor(artifact),
      artifact,
    ]),
  )
  for (const artifact of ARTIFACT_REGISTRY) {
    const boundary = apiReferenceRegistry.artifactBoundaryFor(artifact)
    if (/\b(?:detailed|catalog-only)\b/.test(boundary)) {
      failures.push(
        `${apiReferenceRegistry.artifactAddressFor(artifact)} exposes an internal coverage label in its public artifact boundary`,
      )
    }
  }
  const artifactLabel = (address) => {
    const artifact = artifactByAddress.get(address)
    if (!artifact) return `<unknown:${address}>`
    if (artifact.kind === "import") {
      return artifact.subpath === "."
        ? artifact.packageName
        : `${artifact.packageName}/${artifact.subpath.slice(2)}`
    }
    return artifact.kind === "operated" ? artifact.selector : artifact.moduleName
  }
  const expectedCatalogRows = PACKAGE_CATALOG.map((entry) => {
    const explicitAnchor = entry.canonicalReferenceDestination.startsWith("/docs/api#")
      ? `<span id="${entry.canonicalReferenceDestination.slice("/docs/api#".length)}"></span>`
      : ""
    const artifacts = entry.artifactAddresses
      .map((address) => `\`${artifactLabel(address)}\``)
      .join("<br />")
    const boundaries = entry.artifactAddresses
      .map((address) => apiReferenceRegistry.artifactBoundaryFor(artifactByAddress.get(address)))
      .join("<br />")
    return `| ${explicitAnchor}\`${entry.packageName}\` | ${entry.purpose} | \`${entry.audience}\` | \`${entry.stability}\` | ${artifacts} | ${boundaries} | [README](https://github.com/cacheplane/b4run/blob/main/${entry.readmePath}) | [Reference](${entry.canonicalReferenceDestination}) | [Guide](${entry.conceptualGuideDestination}) |`
  })
  const catalogSource = catalogRange ? apiHubSource.slice(catalogRange.start, catalogRange.end) : ""
  const catalogLines = catalogSource.split(/\r?\n/)
  const maskedCatalogLines = maskMarkdownCodeAndComments(catalogSource).split(/\r?\n/)
  const activeCatalogTableLines = catalogLines.filter(
    (line, index) => line.startsWith("|") && maskedCatalogLines[index]?.trim() !== "",
  )
  const expectedCatalogHeader =
    "| Package | Purpose | Audience | Stability | Surfaces | Artifact boundaries | README | Reference | Guide |"
  const expectedCatalogSeparator = "|---|---|---|---|---|---|---|---|---|"
  const actualCatalogRows = activeCatalogTableLines.slice(2)
  const maskedCatalogSource = maskMarkdownCodeAndComments(catalogSource)
  const markdownCatalogTables =
    maskedCatalogSource.match(
      /^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)+\|?[ \t]*$/gm,
    ) ?? []
  const rawCatalogTableElements =
    maskedCatalogSource.match(/<\/?(?:table|thead|tbody|tfoot|tr|th|td)\b/gi) ?? []
  let remainingCatalogMarkup = maskedCatalogSource.replaceAll("<br />", "")
  for (const entry of PACKAGE_CATALOG) {
    if (!entry.canonicalReferenceDestination.startsWith("/docs/api#")) continue
    const id = entry.canonicalReferenceDestination.slice("/docs/api#".length)
    remainingCatalogMarkup = remainingCatalogMarkup.replaceAll(`<span id="${id}"></span>`, "")
  }
  const activeCatalogMdxConstructs = [
    ...(remainingCatalogMarkup.match(/<\/?[A-Za-z][^>]*>/g) ?? []),
    ...(remainingCatalogMarkup.match(/^\s*(?:import|export)\b.*$/gm) ?? []),
    ...(remainingCatalogMarkup.match(/\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g) ?? []),
  ]
  if (JSON.stringify(actualCatalogRows) !== JSON.stringify(expectedCatalogRows)) {
    failures.push(
      "apps/web/content/docs/api.mdx package catalog must visibly match PACKAGE_CATALOG bidirectionally and in registry order",
    )
  }
  if (
    activeCatalogTableLines[0] !== expectedCatalogHeader ||
    activeCatalogTableLines[1] !== expectedCatalogSeparator
  ) {
    failures.push("apps/web/content/docs/api.mdx package catalog header is malformed")
  }
  if (markdownCatalogTables.length !== 1) {
    failures.push(
      "apps/web/content/docs/api.mdx package catalog must use exactly one Markdown table",
    )
  }
  if (rawCatalogTableElements.length > 0) {
    failures.push("apps/web/content/docs/api.mdx package catalog must not use raw table markup")
  }
  if (activeCatalogMdxConstructs.length > 0) {
    failures.push(
      "apps/web/content/docs/api.mdx package catalog must not contain active MDX components, declarations, or expressions beyond registered anchors and table line breaks",
    )
  }
  const expectedGeneratedBoundary = `Generated surface: \`b4:routes\` (${apiReferenceRegistry.artifactBoundaryFor(apiReferenceRegistry.GENERATED_ROUTES_ARTIFACT)}).`
  if (
    catalogLines.filter((line) => line === expectedGeneratedBoundary).length !== 1 ||
    maskedCatalogSource.includes("Generated surface:") !== true
  ) {
    failures.push(
      "apps/web/content/docs/api.mdx must visibly render the exact generated b4:routes boundary",
    )
  }
  const applicationShortcutDestinations = [
    "/docs/api/sdk",
    "/docs/api/cli",
    "/docs/api/testing",
    "/docs/api/evals",
    "/docs/api/generated-routes",
  ]
  const tableIndex = maskMarkdownCodeAndComments(catalogSource).search(/^\| Package \|/m)
  const sectionHeadingEnd = catalogSource.indexOf("\n")
  const shortcutSource =
    tableIndex === -1
      ? ""
      : catalogSource.slice(sectionHeadingEnd === -1 ? 0 : sectionHeadingEnd + 1, tableIndex)
  const shortcutDestinations = linkDestinations(shortcutSource).filter((destination) =>
    destination.startsWith("/docs/api/"),
  )
  if (
    !/Application shortcuts:/i.test(maskMarkdownCodeAndComments(shortcutSource)) ||
    markdownHeadings("apps/web/content/docs/api.mdx", shortcutSource).length !== 0 ||
    JSON.stringify(shortcutDestinations) !== JSON.stringify(applicationShortcutDestinations)
  ) {
    failures.push(
      "apps/web/content/docs/api.mdx application shortcuts must contain exactly SDK, CLI, Testing, Evals, and generated-routes links before the catalog table with no heading",
    )
  }

  const detailedPackages = PACKAGE_CATALOG.filter(({ canonicalReferenceDestination }) =>
    /^\/docs\/api\/[^#]+$/.test(canonicalReferenceDestination),
  )
  for (const entry of detailedPackages) {
    const readme = readFileSync(resolve(repoRoot, entry.readmePath), "utf8")
    const readmeDestinations = linkDestinations(readme)
    for (const required of [
      `https://b4.run${entry.canonicalReferenceDestination}`,
      `https://b4.run${entry.conceptualGuideDestination}`,
    ]) {
      if (!readmeDestinations.includes(required)) {
        failures.push(
          `${entry.readmePath} is missing registry-derived README contract: ${required}`,
        )
      }
    }
    if (!readme.includes(`from "${entry.packageName}"`)) {
      failures.push(`${entry.readmePath} is missing its primary package import`)
    }
    const ownerMdx = readFileSync(
      resolve(
        repoRoot,
        "apps/web/content/docs",
        `${entry.canonicalReferenceDestination.slice("/docs/".length)}.mdx`,
      ),
      "utf8",
    )
    const knownSymbols = new Set(
      [...maskMarkdownCodeAndComments(ownerMdx).matchAll(/^\| `([^`]+)` \|/gm)].flatMap((match) =>
        match[1] ? [match[1]] : [],
      ),
    )
    if (hasExhaustiveApiSymbolInventory(readme, knownSymbols)) {
      failures.push(`${entry.readmePath} duplicates the exhaustive API inventory`)
    }
    for (const address of entry.artifactAddresses) {
      const artifact = artifactByAddress.get(address)
      if (artifact?.kind !== "import" || artifact.surfaceKind !== "typescript-runtime") {
        continue
      }
      const surface = artifactLabel(address)
      const readmeLines = readme.split(/\r?\n/)
      const maskedReadmeLines = maskMarkdownCodeAndComments(readme).split(/\r?\n/)
      const boundaryLine = readmeLines.find(
        (line, index) =>
          line.includes(`\`${surface}\``) &&
          line.toLowerCase().includes(artifact.runtime) &&
          line.toLowerCase().includes(artifact.stability) &&
          maskedReadmeLines[index]?.trim() !== "",
      )
      if (!boundaryLine) {
        failures.push(
          `${entry.readmePath} must bind ${surface} to ${artifact.runtime} and ${artifact.stability} on one visible line`,
        )
      }
    }
  }

  for (const [packageName, destination] of catalogDestinations) {
    const entry = PACKAGE_CATALOG.find((candidate) => candidate.packageName === packageName)
    if (!entry) {
      failures.push(`PACKAGE_CATALOG is missing ${packageName}`)
      continue
    }
    const readme = readFileSync(resolve(repoRoot, entry.readmePath), "utf8")
    const destinations = linkDestinations(readme)
    for (const required of [
      `https://b4.run${destination}`,
      `https://b4.run${entry.conceptualGuideDestination}`,
    ]) {
      if (!destinations.includes(required)) {
        failures.push(
          `${entry.readmePath} is missing registry-derived README contract: ${required}`,
        )
      }
    }
    if (readme.split(/\r?\n/).length > 50) {
      failures.push(`${entry.readmePath} must remain a concise catalog entrypoint`)
    }
  }
}
const navDocHrefs = navDocEntries.map(({ href }) => href)
const uniqueNavDocHrefs = [...new Set(navDocHrefs)].sort()
const duplicateNavDocHrefs = uniqueNavDocHrefs.filter(
  (href) => navDocHrefs.filter((candidate) => candidate === href).length > 1,
)

if (duplicateNavDocHrefs.length > 0) {
  failures.push(`DOCS_NAV contains duplicate hrefs: ${duplicateNavDocHrefs.join(", ")}`)
}

const docsContentRoot = resolve(repoRoot, "apps/web/content/docs")
const docsWrapperRoot = resolve(repoRoot, "apps/web/app/docs")
const contentDocHrefs = walkFiles(docsContentRoot, (file) => file.endsWith(".mdx"))
  .map((file) => {
    const relativePath = relative(docsContentRoot, file).replaceAll("\\", "/")
    const slug = relativePath.endsWith("/index.mdx")
      ? relativePath.slice(0, -"/index.mdx".length)
      : relativePath.slice(0, -".mdx".length)
    return `/docs/${slug}`
  })
  .sort()
const wrapperDocHrefs = walkFiles(docsWrapperRoot, (file) => basename(file) === "page.tsx")
  .filter((file) => file !== join(docsWrapperRoot, "page.tsx"))
  // Dynamic segments such as [...slug] are routing fallbacks (the docs 404), not pages.
  .filter(
    (file) =>
      !relative(docsWrapperRoot, file)
        .split(/[\\/]/)
        .some((part) => part.startsWith("[")),
  )
  .map((file) => {
    const relativePath = relative(docsWrapperRoot, file).replaceAll("\\", "/")
    return `/docs/${relativePath.slice(0, -"/page.tsx".length)}`
  })
  .sort()
const navDocHrefSet = new Set(uniqueNavDocHrefs)
const contentDocHrefSet = new Set(contentDocHrefs)
const wrapperDocHrefSet = new Set(wrapperDocHrefs)
const apiReferencePageByHref = new Map(
  (apiReferenceRegistry?.API_REFERENCE_PAGES ?? []).map((page) => [page.href, page]),
)
for (const [kind, hrefs] of [
  ["content", contentDocHrefs],
  ["wrapper", wrapperDocHrefs],
]) {
  for (const href of new Set(hrefs)) {
    if (hrefs.filter((candidate) => candidate === href).length > 1) {
      failures.push(`Docs ${kind} contains duplicate normalized route ${href}`)
    }
  }
}
const exactRegisteredDocHrefs = [...uniqueNavDocHrefs, ...apiReferencePageByHref.keys()].sort()
if (JSON.stringify(contentDocHrefs) !== JSON.stringify(exactRegisteredDocHrefs)) {
  failures.push("Authored docs content must exactly match ALL_DOCS_PAGES")
}
if (JSON.stringify(wrapperDocHrefs) !== JSON.stringify(exactRegisteredDocHrefs)) {
  failures.push("Docs wrappers must exactly match ALL_DOCS_PAGES")
}

for (const href of uniqueNavDocHrefs) {
  if (!contentDocHrefSet.has(href)) {
    failures.push(`DOCS_NAV references ${href}, but ${docHrefToContentPath(href)} is missing`)
  }
  if (!wrapperDocHrefSet.has(href)) {
    failures.push(`DOCS_NAV references ${href}, but ${docHrefToPagePath(href)} is missing`)
  }
}

const authoredRegisteredDocs = [
  ...navDocEntries,
  ...[...apiReferencePageByHref.values()].filter(
    ({ href }) => contentDocHrefSet.has(href) && wrapperDocHrefSet.has(href),
  ),
]

const analyzableRegisteredDocs = authoredRegisteredDocs.filter(
  ({ href }) => contentDocHrefSet.has(href) && wrapperDocHrefSet.has(href),
)
const seoTitlesByPath = staticSeoTitles(
  readFileSync(resolve(repoRoot, "apps/web/app/seo/registry.ts"), "utf8"),
)
const registeredDocAnalyses = analyzeDocTitlesBatch(
  analyzableRegisteredDocs.map(({ href }) => ({
    mdxSource: readFileSync(resolve(repoRoot, docHrefToContentPath(href)), "utf8"),
    wrapperSource: readFileSync(resolve(repoRoot, docHrefToPagePath(href)), "utf8"),
    wrapperPath: resolve(repoRoot, docHrefToPagePath(href)),
    seoTitlesByPath,
    canonicalHref: href,
  })),
)

for (const [index, { label, href }] of analyzableRegisteredDocs.entries()) {
  const contentPath = resolve(repoRoot, docHrefToContentPath(href))
  const wrapperPath = resolve(repoRoot, docHrefToPagePath(href))
  const {
    firstH1,
    metadataTitle,
    metadataContractFailures,
    contentImportTarget,
    docsPageImportTarget,
    docsPageHref,
  } = registeredDocAnalyses[index] ?? {}

  if (firstH1 !== label) {
    failures.push(
      `${docHrefToContentPath(href)} first H1 ${JSON.stringify(firstH1)} does not match DOCS_NAV label ${JSON.stringify(label)}`,
    )
  }
  if (metadataTitle !== label) {
    failures.push(
      `${docHrefToPagePath(href)} metadata.title ${JSON.stringify(metadataTitle)} does not match DOCS_NAV label ${JSON.stringify(label)}`,
    )
  }
  for (const metadataContractFailure of metadataContractFailures ?? []) {
    failures.push(`${docHrefToPagePath(href)} ${metadataContractFailure}`)
  }
  const importedContentPath =
    typeof contentImportTarget === "string"
      ? resolve(dirname(wrapperPath), contentImportTarget)
      : null
  if (importedContentPath !== contentPath) {
    failures.push(
      `${docHrefToPagePath(href)} must default-import its route-derived MDX source ${docHrefToContentPath(href)}; received ${JSON.stringify(contentImportTarget ?? null)}`,
    )
  }
  const importedDocsPagePath =
    typeof docsPageImportTarget === "string"
      ? `${resolve(dirname(wrapperPath), docsPageImportTarget)}.tsx`
      : null
  const canonicalDocsPagePath = resolve(repoRoot, "apps/web/app/components/docs/DocsPage.tsx")
  if (importedDocsPagePath !== canonicalDocsPagePath) {
    failures.push(
      `${docHrefToPagePath(href)} must import the canonical DocsPage component; received ${JSON.stringify(docsPageImportTarget ?? null)}`,
    )
  }
  if (docsPageHref !== href) {
    failures.push(
      `${docHrefToPagePath(href)} DocsPage href ${JSON.stringify(docsPageHref ?? null)} does not match canonical route ${JSON.stringify(href)}`,
    )
  }
}

for (const href of contentDocHrefs) {
  if (!navDocHrefSet.has(href) && !apiReferencePageByHref.has(href)) {
    failures.push(`Authored docs content for ${href} is not registered in DOCS_NAV`)
  } else if (apiReferencePageByHref.has(href) && !wrapperDocHrefSet.has(href)) {
    failures.push(`Authored API reference content for ${href} is missing its paired wrapper`)
  }
}

for (const href of wrapperDocHrefs) {
  if (!navDocHrefSet.has(href) && !apiReferencePageByHref.has(href)) {
    failures.push(`Docs wrapper for ${href} is not registered in DOCS_NAV`)
  } else if (apiReferencePageByHref.has(href) && !contentDocHrefSet.has(href)) {
    failures.push(`API reference wrapper for ${href} is missing its paired content`)
  }
}

// Error-code registry ↔ docs drift guard. Every registry `docsPath` must
// resolve to a real /docs/<slug> nav page, and /docs/errors must list exactly
// the registry's codes. Reuses docs-bundle nav parsing for page existence.
const sdkEntryUrl = pathToFileURL(resolve(repoRoot, "packages/sdk/dist/index.js")).href
const sdkEntry = await import(sdkEntryUrl).catch((error) => {
  failures.push(
    `Error-docs guard could not import packages/sdk/dist/index.js — did you run pnpm build? (${error.message})`,
  )
  return null
})
const docsBundleUrl = pathToFileURL(resolve(repoRoot, "packages/cli/dist/lib/docs-bundle.js")).href
const docsBundle = await import(docsBundleUrl).catch((error) => {
  failures.push(
    `Error-docs guard could not import packages/cli/dist/lib/docs-bundle.js — did you run pnpm build? (${error.message})`,
  )
  return null
})

if (sdkEntry?.B4_ERRORS && docsBundle?.loadDocsPages) {
  const registry = sdkEntry.B4_ERRORS
  const codes = Object.keys(registry)
  const navSlugs = new Set(
    (await docsBundle.loadDocsPages(resolve(repoRoot, "apps/web/app/components/docs/nav.ts"))).map(
      (entry) => entry.slug,
    ),
  )

  for (const code of codes) {
    const docsPath = registry[code].docsPath
    if (!docsPath) {
      continue
    }
    const slug = docsPath.replace(/^\/docs\//, "").replace(/#.*$/, "")
    if (!navSlugs.has(slug)) {
      failures.push(
        `B4_ERRORS.${code} docsPath ${docsPath} points at /docs/${slug}, which is not a known docs page`,
      )
    }
  }

  const errorsMdxPath = resolve(repoRoot, "apps/web/content/docs/errors.mdx")
  const errorsMdx = readFileSync(errorsMdxPath, "utf8")
  const listed = new Set([...errorsMdx.matchAll(/B4_E\d{4}/g)].map((m) => m[0]))
  const missing = codes.filter((code) => !listed.has(code))
  const extra = [...listed].filter((code) => !codes.includes(code))
  if (missing.length > 0) {
    failures.push(
      `apps/web/content/docs/errors.mdx is missing registry codes: ${missing.join(", ")} — run node scripts/generate-error-docs.mjs`,
    )
  }
  if (extra.length > 0) {
    failures.push(
      `apps/web/content/docs/errors.mdx lists codes not in the registry: ${extra.join(", ")} — run node scripts/generate-error-docs.mjs`,
    )
  }
}

// gpt-5-family example check — B4's docs convention is that OpenAI examples
// use only the gpt-5 family (canonical default gpt-5.4-mini); legacy OpenAI ids
// (gpt-4*, gpt-3*, o1*) must not appear as an example `model:` value. This is
// intentionally narrow: it only matches an OpenAI legacy id used as a
// `model:` value, so non-OpenAI provider ids (llama, claude, gemini, ...) are
// never flagged. `api.mdx` is the model-id REFERENCE page and intentionally
// lists legacy ids across every provider (for readers picking a provider), so
// it is excluded entirely.
const OPENAI_LEGACY_MODEL_RE = /model:\s*["'](gpt-4|gpt-3|o1)[^"']*["']/g
const docsContentDir = resolve(repoRoot, "apps/web/content/docs")
const apiMdxPath = resolve(docsContentDir, "api.mdx")
const docsMdxFiles = walkFiles(docsContentDir, (file) => file.endsWith(".mdx"))

for (const filePath of docsMdxFiles) {
  if (filePath === apiMdxPath) {
    continue
  }
  const source = readFileSync(filePath, "utf8")
  for (const match of source.matchAll(OPENAI_LEGACY_MODEL_RE)) {
    failures.push(
      `${relativeToRoot(filePath)} uses an OpenAI legacy model id as an example (\`${match[0]}\`) — docs examples must use the gpt-5 family (canonical default gpt-5.4-mini)`,
    )
  }
}

// CLI surface check — drive from the commander registry to catch docs drift.
// Every user-facing command name and every long option must be referenced in
// cli.mdx. The internal `dev-child` command is excluded (not user-facing).
const cliMdxPath = resolve(repoRoot, "apps/web/content/docs/cli.mdx")
const cliMdx = readFileSync(cliMdxPath, "utf8")

const cliEntryUrl = pathToFileURL(resolve(repoRoot, "packages/cli/dist/index.js")).href
const cliEntry = await import(cliEntryUrl).catch((error) => {
  failures.push(
    `CLI surface check could not import packages/cli/dist/index.js — did you run pnpm build? (${error.message})`,
  )
  return null
})

if (cliEntry?.createProgram) {
  const noopIo = {
    stdout: () => undefined,
    stderr: () => undefined,
  }
  const program = cliEntry.createProgram(noopIo)

  const HIDDEN_COMMANDS = new Set(["__dev-child"])

  for (const command of program.commands) {
    const name = command.name()
    if (HIDDEN_COMMANDS.has(name)) {
      continue
    }

    if (!cliMdx.includes(`b4 ${name}`)) {
      failures.push(`apps/web/content/docs/cli.mdx is missing reference to command \`b4 ${name}\``)
    }

    for (const option of command.options) {
      const flag = option.long ?? option.short
      if (!flag) {
        continue
      }
      if (!cliMdx.includes(flag)) {
        failures.push(
          `apps/web/content/docs/cli.mdx is missing reference to \`${flag}\` (option of \`b4 ${name}\`)`,
        )
      }
    }
  }
}

// Public package docs check — every package manifest under packages/ must have
// a sibling README, and packages with source exports must be findable from
// either the API reference or their own README.
const apiMdx = readFileSync(resolve(repoRoot, "apps/web/content/docs/api.mdx"), "utf8")
const frozenApiHeadingIds = [
  "api-reference",
  "package-and-surface-index",
  "reference-conventions",
  "b4runsdk",
  "agent",
  "agentconfig",
  "agentconfig-1",
  "reasoningconfig",
  "retryconfig",
  "b4agent",
  "subagent-delegation-types",
  "isb4agentvalue",
  "middleware",
  "definemiddlewarefn",
  "allowcontext",
  "rejectstatus-body",
  "b4middleware",
  "middlewarerequest",
  "middlewareresult",
  "continueresult",
  "rejectresult",
  "memory",
  "definememorydef",
  "definedmemory",
  "memoryscopedimension",
  "route-configuration",
  "routeconfig",
  "routekind",
  "route-types",
  "routestatemap",
  "routetoolmap",
  "runtime",
  "runtimecontexttools",
  "runtimetool",
  "toolregistry",
  "b4toolcontext",
  "workspacefs",
  "models",
  "knownmodelid",
  "modelproviderid",
  "openaimodelid",
  "googlemodelid",
  "anthropicmodelid",
  "xaimodelid",
  "inferprovidermodel",
  "supported_agent_providers",
  "validatemodelidopts",
  "modelidvalidation",
  "model-id-constants",
  "backend-adapter",
  "backendadapter",
  "utilities",
  "prettifyt",
  "b4runcli",
  "serveruntimeoptions",
  "loadstaticmodulesmanifesturl",
  "b4staticmodules-and-staticroutemodule",
  "b4runclifetch",
  "b4runcliruntime",
  "b4runcore",
  "capability-exports",
  "createcapabilityregistrymarkers-and-applycapabilities",
  "gatetoolop-and-wraptoolwithapproval",
  "createworkspacefsoptions",
  "loadb4configoptions-and-configvalue",
  "discoverroutesoptions-findb4appoptions-and-route-segments",
  "state-and-typegen-helpers",
  "tool-scope",
  "storage-type-re-export",
  "b4runag-ui",
  "id-factories",
  "toaguieventschunks-context",
  "fromrunagentinputinput",
  "sse-subpath-encodeaguisseevent-accept",
  "b4runmemory",
  "memorystore",
  "memoryrecord",
  "memoryquery",
  "browsequery-browsepage-and-memorystats",
  "b4runmemorybrowse",
  "b4runmemory-pgvector",
  "pgvectormemorystoreoptions",
  "pgvectormemorystore",
  "vectorcolumndefdimensions",
  "initschemaclient-options",
  "assertidentifiername-value",
  "b4runpostgres-storage",
  "postgresstoreoptions",
  "b4runpostgres-storagenode",
  "postgrescheckpointeroptions",
  "createpostgresthreadsstoreoptions",
  "createpostgrespermissionsstoreoptions",
  "assertidentifiername-value-1",
  "default_schema--default_table_prefix",
  "b4runtesting",
  "harnesses",
  "aimock-fixtures-and-recording",
  "matchers",
  "run-result-utilities",
  "memory-protocol-and-subprocess-helpers",
  "example",
  "b4runevals",
  "eval-definition-and-execution",
  "scores-and-gates",
  "built-in-scorers",
  "memory-scorers",
  "example-1",
  "b4routes-generated",
  "routetoolsp",
  "routestatep",
  "where-to-read-more",
  "related",
]
const apiHeadingIds = markdownHeadings("apps/web/content/docs/api.mdx", apiMdx).map(({ id }) => id)
if (JSON.stringify(apiHeadingIds) !== JSON.stringify(frozenApiHeadingIds)) {
  failures.push(
    `apps/web/content/docs/api.mdx must retain exactly ${frozenApiHeadingIds.length} frozen heading ids in order with no additions`,
  )
}
const requiredApiPackageHeadings = [
  "@b4run/sdk",
  "@b4run/cli",
  "@b4run/core",
  "@b4run/ag-ui",
  "@b4run/memory",
  "@b4run/memory-pgvector",
  "@b4run/postgres-storage",
  "@b4run/testing",
  "@b4run/evals",
]
for (const packageName of requiredApiPackageHeadings) {
  if (!apiMdx.split(/\r?\n/).includes(`## ${packageName}`)) {
    failures.push(`apps/web/content/docs/api.mdx is missing package heading: ${packageName}`)
  }
}

for (const manifestPath of packageManifests()) {
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"))
  const packageDir = manifestPath.replace(/\/package\.json$/, "")
  const relPackageDir = relativeToRoot(packageDir)
  const readmePath = join(packageDir, "README.md")
  if (!existsSync(readmePath)) {
    failures.push(`${relPackageDir} is missing README.md`)
    continue
  }

  const readme = readFileSync(readmePath, "utf8")
  if (typeof manifest.name === "string" && manifest.name.startsWith("@b4run/")) {
    const sourceIndex = join(packageDir, "src", "index.ts")
    if (existsSync(sourceIndex)) {
      const source = readFileSync(sourceIndex, "utf8")
      const hasPublicExports = /^export\s/m.test(source)
      const mentionedInApi = apiMdx.includes(manifest.name)
      const mentionedInReadme = readme.includes(manifest.name)
      if (hasPublicExports && !mentionedInApi && !mentionedInReadme) {
        failures.push(
          `${relPackageDir} has public exports but is not mentioned in API docs or its README`,
        )
      }
    }
  }
}

// Current protocol-ownership contract. This is deliberately a static list, not
// runtime route discovery: route matching is implemented with regex literals,
// and additions require an explicit product-doc decision about which page owns
// their public contract.
const agentProtocolDocsPath = resolve(
  repoRoot,
  "apps/web/content/docs/dev-server/agent-protocol.mdx",
)
const agentProtocolDocs = existsSync(agentProtocolDocsPath)
  ? readFileSync(agentProtocolDocsPath, "utf8")
  : ""
const agUiDocs = readFileSync(resolve(repoRoot, "apps/web/content/docs/ag-ui.mdx"), "utf8")
for (const required of [
  "POST /agui/{routeId}",
  "%2Fchat%23agent",
  "@b4run/ag-ui",
  "RunAgentInput.resume",
]) {
  if (!agUiDocs.includes(required)) {
    failures.push(`apps/web/content/docs/ag-ui.mdx is missing AG-UI endpoint text: ${required}`)
  }
}

for (const endpoint of [
  "POST /runs/:run_id/cancel",
  "GET /threads/:thread_id/history",
  "POST /threads/:thread_id/commands",
  "POST /threads/:thread_id/stream",
  ...storeEndpoints,
]) {
  if (!agentProtocolDocs.includes(endpoint)) {
    failures.push(
      `apps/web/content/docs/dev-server/agent-protocol.mdx is missing endpoint text: ${endpoint}`,
    )
  }
}

// Chart docs drift check — chart appVersion should track the current B4
// package train unless a chart intentionally documents otherwise.
const cliPackage = JSON.parse(readFileSync(resolve(repoRoot, "packages/cli/package.json"), "utf8"))
for (const chartYaml of ["charts/b4-app/Chart.yaml", "charts/b4-sandbox-infra/Chart.yaml"]) {
  const source = readFileSync(resolve(repoRoot, chartYaml), "utf8")
  const match = source.match(/^appVersion:\s*["']?([^"'\n]+)["']?$/m)
  if (match?.[1] !== cliPackage.version) {
    failures.push(
      `${chartYaml} appVersion (${match?.[1] ?? "missing"}) does not match @b4run/cli ${cliPackage.version}`,
    )
  }
}

const userFacingRoots = [
  "README.md",
  "CONTRIBUTING.md",
  "CONTRIBUTORS.md",
  "SECURITY.md",
  "CODE_OF_CONDUCT.md",
  "apps/web/app",
  "apps/web/content",
  "docs",
  "packages",
  // Changesets become CHANGELOG prose verbatim when the Version PR runs. Scanning
  // them here is what makes a banned phrase fail on the PR that writes it, rather
  // than on main after the release bakes it in — the failure mode that took main
  // red when a changeset described a template as byte-identical to its source.
  ".changeset",
]

const forbiddenContent = [
  {
    pattern: /\/memory\/candidates\b/,
    message: "references the retired candidate review routes. Use Agent Protocol Store",
    shouldCheck: (filePath) => !/\.test\.[cm]?[jt]sx?$/.test(filePath),
  },
  {
    pattern: /(?:dawn-ai|dawnai)\.org/,
    message: "uses a retired Dawn domain",
  },
  {
    pattern:
      /b4 run ['"](?:\/hello\/acme|hello\/\[tenant\]|\/support\/acme|\/support\/\[tenant\]\/research)['"]/,
    message: "uses a concrete dynamic route instead of the parameterized route id with JSON input",
  },
  {
    pattern: /export default (?:graph|chain)\b/,
    message: "uses a default graph/chain route export instead of named route exports",
  },
  {
    pattern: /route_path["']?\s*:\s*["']\/[^"']+/,
    message: "uses a route_path value that is not the source entry file path",
  },
  {
    pattern: /(^|[^/.])b4\.generated\.d\.ts/,
    message: "references b4.generated.d.ts without the .b4/ directory",
    shouldCheck: (filePath) => /\.(md|mdx|tape)$/.test(filePath),
  },
  {
    pattern: /b4 test --url/,
    message: "uses the removed command-level b4 test --url flag",
  },
  {
    pattern: /agent\.bindTools/,
    message: "describes generated agent entries with the old bindTools path",
  },
  {
    pattern: /\.b4\/generated/,
    message: "references the old generated types directory",
  },
  {
    pattern: /openai:gpt/,
    message: "uses provider-prefixed OpenAI model ids in B4 agent examples",
  },
  {
    pattern:
      /speaks the LangSmith protocol natively|What works locally works in production|without translation|byte-identical/,
    message: "overstates local/prod protocol or deployment parity",
  },
  {
    pattern: /auto-bound|auto-registered/,
    message: "uses old tool auto-binding wording",
  },
  {
    pattern: /pgvector is a planned follow-up backend/,
    message: "describes pgvector as planned even though @b4run/memory-pgvector ships",
    shouldCheck: (filePath) => !/CHANGELOG\.md$/.test(filePath),
  },
  {
    pattern: /multimodal_not_supported|[Mm]ultimodal content is refused/,
    message:
      "describes the retired multimodal refusal; media parts are carried and what the model cannot take is dropped and announced",
    shouldCheck: (filePath) => !/CHANGELOG\.md$/.test(filePath),
  },
]

const userFacingFiles = []
for (const root of userFacingRoots) {
  const full = resolve(repoRoot, root)
  const stat = statSync(full)
  if (stat.isDirectory()) {
    walkFiles(
      full,
      (file) =>
        /\.(md|mdx|ts|tsx|mjs|js|json|tape)$/.test(file) &&
        !file.includes("/docs/superpowers/") &&
        !file.endsWith("/CHANGELOG.md") &&
        !file.includes("/packages/create-b4-app/dist/"),
      userFacingFiles,
    )
  } else {
    userFacingFiles.push(full)
  }
}

const knownDocHrefs = new Set([
  ...apiIndex.entries.map((item) => item.href),
  ...apiIndex.symbols.map((item) => item.href),
  ...uniqueNavDocHrefs,
  ...(apiReferenceRegistry?.API_REFERENCE_PAGES.map(({ href }) => href) ?? []),
])
for (const filePath of userFacingFiles) {
  const source = readFileSync(filePath, "utf8")
  const links = source.matchAll(/(?:href:\s*|]\()["']?(\/docs\/[^"',)\s#}]+)/g)
  for (const match of links) {
    const href = match[1]
    if (href && !knownDocHrefs.has(href)) {
      failures.push(`${relativeToRoot(filePath)} links to unknown docs page ${href}`)
    }
  }
}

const today = new Date().toISOString().slice(0, 10)
for (const filePath of userFacingFiles) {
  const source = readFileSync(filePath, "utf8")
  if (isDraftBlogPost(filePath, source)) {
    continue
  }

  for (const { pattern, message, shouldCheck } of forbiddenContent) {
    if (typeof shouldCheck === "function" && !shouldCheck(filePath)) {
      continue
    }
    if (pattern.test(source)) {
      failures.push(`${relativeToRoot(filePath)} ${message}`)
    }
  }

  if (filePath.includes("/apps/web/content/blog/")) {
    const date = frontmatterDate(source)
    if (date && date > today) {
      failures.push(
        `${relativeToRoot(filePath)} is future-dated (${date}) but is not marked draft: true`,
      )
    }
  }
}

if (failures.length > 0) {
  console.error("Docs completeness check failed.")
  for (const failure of failures) {
    console.error(`- ${failure}`)
  }
  process.exit(1)
}

console.log("Docs completeness check passed.")
