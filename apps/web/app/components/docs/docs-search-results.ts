import { type DocsArea, docsArea } from "./doc-sections"
import type { DocsSearchEntry, DocsSearchHeading } from "./search-index"

export interface DocsSearchResult {
  readonly area?: DocsArea
  readonly href: string
  readonly title: string
  readonly section: string
  readonly heading?: DocsSearchHeading
  /** First paragraph of the page intro (page rows) or the heading's section. */
  readonly text?: string
  readonly terms?: readonly string[]
  readonly aliases: readonly string[]
  readonly canonicalAliases: readonly string[]
  readonly aliasSurfaces?: Readonly<Record<string, string>>
  readonly key: string
}

/** Why a result matched, when the title alone does not say. */
export type DocsSearchMatch =
  | {
      readonly kind: "alias"
      readonly alias: string
      readonly surface?: string
    }
  | { readonly kind: "code"; readonly term: string }
  | {
      readonly kind: "text"
      readonly before: string
      readonly match: string
      readonly after: string
    }

export interface DocsSearchHit extends DocsSearchResult {
  readonly match?: DocsSearchMatch
  /** Holds only some of the words typed; shown when nothing holds them all. */
  readonly partial?: true
}

export function flattenDocsSearchIndex(
  index: readonly DocsSearchEntry[],
): readonly DocsSearchResult[] {
  const results: DocsSearchResult[] = []
  for (const entry of index) {
    const bodies = new Map((entry.sections ?? []).map((section) => [section.anchor, section]))
    const intro = bodies.get(null)
    results.push({
      area: entry.area ?? docsArea(entry.href) ?? "framework",
      href: entry.href,
      title: entry.title,
      section: entry.section,
      ...(intro?.text ? { text: intro.text } : {}),
      ...(intro?.terms.length ? { terms: intro.terms } : {}),
      aliases: entry.aliases,
      canonicalAliases: entry.canonicalAliases,
      ...(entry.aliasSurfaces ? { aliasSurfaces: entry.aliasSurfaces } : {}),
      key: entry.href,
    })
    for (const heading of entry.headings) {
      if (heading.level === 1) continue
      const body = bodies.get(heading.anchor)
      results.push({
        area: entry.area ?? docsArea(entry.href) ?? "framework",
        href: `${entry.href}#${heading.anchor}`,
        title: entry.title,
        section: entry.section,
        heading,
        ...(body?.text ? { text: body.text } : {}),
        ...(body?.terms.length ? { terms: body.terms } : {}),
        aliases: [],
        canonicalAliases: [],
        key: `${entry.href}#${heading.anchor}`,
      })
    }
  }
  return results
}

type MatchKind = "exact" | "prefix" | "word" | "contains"

function matchKind(query: string, target: string): MatchKind | null {
  const q = query.toLowerCase()
  const t = target.toLowerCase()
  if (t === q) return "exact"
  if (t.startsWith(q)) return "prefix"
  if (t.includes(` ${q}`)) return "word"
  if (t.includes(q)) return "contains"
  return null
}

// Tiered scores: what a reader types is usually a concept, so guide titles
// and headings outrank partial API export names. Only an exact export name
// (or package name) can beat a page title that merely starts with or contains
// the query; an exact page title beats everything. Body text ranks below
// every title and heading match: it finds pages the titles miss without
// reordering the pages the titles already find.
const TITLE_SCORES: Record<MatchKind, number> = {
  exact: 400,
  prefix: 300,
  word: 200,
  contains: 120,
}
const CANONICAL_ALIAS_SCORES: Record<MatchKind, number> = {
  exact: 380,
  prefix: 110,
  word: 90,
  contains: 60,
}
const ALIAS_SCORES: Record<MatchKind, number> = {
  exact: 360,
  prefix: 100,
  word: 80,
  contains: 50,
}
const HEADING_SCORES: Record<MatchKind, number> = {
  exact: 180,
  prefix: 160,
  word: 130,
  contains: 70,
}
// A code identifier is typed deliberately, so an exact one is worth more than
// a word in prose.
const TERM_SCORES: Record<MatchKind, number> = {
  exact: 110,
  prefix: 45,
  word: 0,
  contains: 30,
}
const BODY_WORD_SCORE = 60
const BODY_CONTAINS_SCORE = 40
// Several words, in any order. All of them in a page's title ranks with an
// exact title; all in its title, section and area with a title that starts with
// the query; a heading's own words rank the same way below both.
const WORDS_IN_TITLE_SCORE = 390
const WORDS_IN_PAGE_CONTEXT_SCORE = 290
const WORDS_IN_HEADING_SCORE = 175
const WORDS_IN_HEADING_CONTEXT_SCORE = 125
const WORDS_IN_BODY_SCORE = 35
/** Added for each word that the title or heading also holds. */
const WORD_IN_NAME_SCORE = 10

function scoreWith(table: Record<MatchKind, number>, query: string, target: string): number {
  const kind = matchKind(query, target)
  return kind ? table[kind] : 0
}

function bestOf(
  table: Record<MatchKind, number>,
  query: string,
  values: readonly string[],
): { readonly score: number; readonly value?: string } {
  let best: { score: number; value?: string } = { score: 0 }
  for (const value of values) {
    const score = scoreWith(table, query, value)
    if (score > best.score) best = { score, value }
  }
  return best
}

const WORD_START = /[\s([{"'/.,:;-]/

/** Index of `needle` in `haystack` (both lower-cased), preferring a word start. */
function findWord(haystack: string, needle: string): { index: number; word: boolean } {
  let index = haystack.indexOf(needle)
  const first = index
  while (index !== -1) {
    if (index === 0 || WORD_START.test(haystack[index - 1] ?? "")) return { index, word: true }
    index = haystack.indexOf(needle, index + 1)
  }
  return { index: first, word: false }
}

const SNIPPET_BEFORE = 40
const SNIPPET_AFTER = 100

function snippet(text: string, index: number, length: number): DocsSearchMatch {
  let start = Math.max(0, index - SNIPPET_BEFORE)
  if (start > 0) {
    const space = text.indexOf(" ", start)
    start = space !== -1 && space < index ? space + 1 : start
  }
  let end = Math.min(text.length, index + length + SNIPPET_AFTER)
  if (end < text.length) {
    const space = text.lastIndexOf(" ", end)
    end = space > index + length ? space : end
  }
  return {
    kind: "text",
    before: `${start > 0 ? "…" : ""}${text.slice(start, index)}`,
    match: text.slice(index, index + length),
    after: `${text.slice(index + length, end)}${end < text.length ? "…" : ""}`,
  }
}

function bodyMatch(
  query: string,
  result: DocsSearchResult,
): { readonly score: number; readonly match?: DocsSearchMatch } {
  const text = result.text
  if (!text) return { score: 0 }
  const lower = text.toLowerCase()
  const q = query.toLowerCase()
  const phrase = findWord(lower, q)
  if (phrase.index !== -1) {
    return {
      score: phrase.word ? BODY_WORD_SCORE : BODY_CONTAINS_SCORE,
      match: snippet(text, phrase.index, q.length),
    }
  }
  return { score: 0 }
}

/** Words a question carries that say nothing about its subject. */
const STOP_WORDS = new Set(
  (
    "a an and any are as at be by can could did do does docs documentation for from guide how i if " +
    "in into is it its me my need of on or our please should so that the then there this to " +
    "tutorial want was we what when where which who why will with would you your"
  ).split(" "),
)

/** A query as words, without filler. A query of nothing but filler keeps it all. */
export function queryWords(query: string): readonly string[] {
  const words = query
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.replace(/^[("'“‘]+|[)"'”’?!.,;:]+$/g, ""))
    .filter(Boolean)
  const kept = words.filter((word) => !STOP_WORDS.has(word))
  return [...new Set(kept.length > 0 ? kept : words)]
}

/** The word as typed, then its stems: any of them counts as the word. */
type QueryWord = readonly string[]

const SHORT_WORD = 3
const SHORT_WORD_ENDING = /^(?:s|ed|[a-z]?ing)?(?![\p{L}\p{N}])/u

/** Where a word starts in lower-cased text, or -1. "api" must not find "apiece". */
function wordIndex(haystack: string, word: QueryWord): number {
  for (const form of word) {
    let index = haystack.indexOf(form)
    while (index !== -1) {
      const starts = index === 0 || WORD_START.test(haystack[index - 1] ?? "")
      const rest = haystack.slice(index + form.length, index + form.length + 6)
      if (starts && (form.length > SHORT_WORD || SHORT_WORD_ENDING.test(rest))) return index
      index = haystack.indexOf(form, index + 1)
    }
  }
  return -1
}

/** Scores a query of several words by where they fall, whatever their order. */
function wordsMatch(
  words: readonly QueryWord[],
  result: DocsSearchResult,
): {
  readonly score: number
  readonly found: number
  readonly match?: DocsSearchMatch
} {
  const name = (result.heading?.text ?? result.title).toLowerCase()
  const context = `${result.heading ? result.title : ""} ${result.section} ${result.area ?? ""}`
  const lowerContext = context.toLowerCase()
  const body = (result.text ?? "").toLowerCase()
  let inName = 0
  let inNameOrContext = 0
  let found = 0
  for (const word of words) {
    const named = wordIndex(name, word) !== -1
    const placed = named || wordIndex(lowerContext, word) !== -1
    if (named) inName++
    if (placed) inNameOrContext++
    if (placed || wordIndex(body, word) !== -1) found++
  }
  // The fewer other words a title has, the closer it is to what was typed.
  const extra = Math.min(name.split(/\s+/).filter((w) => !STOP_WORDS.has(w)).length, 8)
  if (inName === words.length) {
    return {
      found,
      score: (result.heading ? WORDS_IN_HEADING_SCORE : WORDS_IN_TITLE_SCORE) - extra,
    }
  }
  if (inName > 0 && inNameOrContext === words.length) {
    const base = result.heading ? WORDS_IN_HEADING_CONTEXT_SCORE : WORDS_IN_PAGE_CONTEXT_SCORE
    return { found, score: base - extra }
  }
  const first = words
    .map((word) => ({ word, index: wordIndex(body, word) }))
    .filter(({ index }) => index !== -1)
    .sort((left, right) => left.index - right.index)[0]
  const typed = first?.word.find((form) => body.startsWith(form, first.index))
  return {
    found,
    score: WORDS_IN_BODY_SCORE + inName * WORD_IN_NAME_SCORE,
    ...(first && typed && result.text
      ? { match: snippet(result.text, first.index, typed.length) }
      : {}),
  }
}

/**
 * Light English stemming for single-word queries, so "retries" also finds
 * "retry" and "streaming" finds "stream". Variants score slightly below the
 * word as typed.
 */
export function queryVariants(query: string): readonly string[] {
  const q = query.toLowerCase()
  if (q.includes(" ") || q.length < 5) return []
  const variants = new Set<string>()
  if (q.endsWith("ies")) variants.add(`${q.slice(0, -3)}y`)
  else if (/(?:ches|shes|sses|xes)$/.test(q)) variants.add(q.slice(0, -2))
  else if (q.endsWith("s") && !q.endsWith("ss")) variants.add(q.slice(0, -1))
  if (q.endsWith("ing")) variants.add(q.slice(0, -3))
  if (q.endsWith("ed")) variants.add(q.slice(0, -2))
  // "migrate" finds "migrating" and "migration", "configure" "configuration".
  if (/(?:at|ur|iz)e$/.test(q)) variants.add(q.slice(0, -1))
  if (q.endsWith("ation")) variants.add(q.slice(0, -5))
  if (q.endsWith("ment")) variants.add(q.slice(0, -4))
  return [...variants].filter((variant) => variant.length >= 3 && variant !== q)
}

const VARIANT_FACTOR = 0.9

interface Scored {
  readonly score: number
  readonly textScore: number
  readonly match?: DocsSearchMatch
}

function scoreResult(query: string, result: DocsSearchResult): Scored {
  // A page row is scored on its title. A heading row is scored on its
  // heading text, and only weakly on its page's title, so the page itself
  // (and headings that really match) stay above its unrelated sections.
  const titleScore = scoreWith(TITLE_SCORES, query, result.title)
  const textScore = result.heading
    ? Math.max(scoreWith(HEADING_SCORES, query, result.heading.text), titleScore * 0.25)
    : titleScore
  const alias = bestOf(ALIAS_SCORES, query, result.aliases)
  const canonicalAlias = bestOf(CANONICAL_ALIAS_SCORES, query, result.canonicalAliases)
  const term = bestOf(TERM_SCORES, query, result.terms ?? [])
  const body = bodyMatch(query, result)
  const sectionScore = scoreWith(TITLE_SCORES, query, result.section) * 0.05
  const best = Math.max(textScore, alias.score, canonicalAlias.score, term.score, body.score)

  let match: DocsSearchMatch | undefined
  const aliasWin = canonicalAlias.score >= alias.score ? canonicalAlias : alias
  if (aliasWin.value && aliasWin.score === best && aliasWin.score > textScore) {
    const surface = result.aliasSurfaces?.[aliasWin.value]
    match = { kind: "alias", alias: aliasWin.value, ...(surface ? { surface } : {}) }
  } else if (body.match && body.score === best && best > textScore) {
    match = body.match
  } else if (term.value && term.score === best && best > textScore) {
    match = { kind: "code", term: term.value }
  }
  return { score: best + sectionScore, textScore, ...(match ? { match } : {}) }
}

const RESULT_LIMIT = 20

interface RankedResult extends Scored {
  readonly result: DocsSearchResult
  readonly index: number
}

/** The best score of the query and its variants, each a little below the word as typed. */
function scoreVariants(
  query: string,
  variants: readonly string[],
  result: DocsSearchResult,
): Scored {
  let scored = scoreResult(query, result)
  for (const variant of variants) {
    const candidate = scoreResult(variant, result)
    if (candidate.score * VARIANT_FACTOR > scored.score) {
      scored = { ...candidate, score: candidate.score * VARIANT_FACTOR }
    }
  }
  return scored
}

function toHits(ranked: readonly RankedResult[], partial: boolean): readonly DocsSearchHit[] {
  return [...ranked]
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .slice(0, RESULT_LIMIT)
    .map(({ result, match }) => ({
      ...result,
      ...(match ? { match } : {}),
      ...(partial ? { partial: true as const } : {}),
    }))
}

/**
 * Ranks the index against a query. The query is matched as a phrase, then as
 * words with the filler removed ("how do i deploy" is "deploy"). When no
 * section holds every word, the ones holding the most are offered instead.
 */
export function filterDocsSearchResults(
  query: string,
  all: readonly DocsSearchResult[],
): readonly DocsSearchHit[] {
  const normalizedQuery = query.trim().replace(/\s+/g, " ")
  if (!normalizedQuery) return all.slice(0, RESULT_LIMIT)
  const typed = queryWords(normalizedQuery)
  // One word left is a one-word query, with everything that ranking knows
  // about titles and exports.
  const only = typed.length === 1 ? typed[0] : undefined
  const phrases = [...new Set([normalizedQuery, ...(only ? [only] : [])])]
  const words = only ? [] : typed.map((word): QueryWord => [word, ...queryVariants(word)])

  const full: RankedResult[] = []
  const some: RankedResult[] = []
  all.forEach((result, index) => {
    let scored: Scored = { score: 0, textScore: 0 }
    for (const phrase of phrases) {
      const candidate = scoreVariants(phrase, queryVariants(phrase), result)
      if (candidate.score > scored.score) scored = candidate
    }
    if (words.length > 0) {
      const { found, ...match } = wordsMatch(words, result)
      if (found === words.length && match.score > scored.score) {
        scored = { ...match, textScore: 0 }
      } else if (found > 0 && scored.score === 0) {
        some.push({
          result,
          index,
          ...match,
          score: found * 1000 + match.score,
          textScore: 0,
        })
      }
    }
    if (scored.score > 0) full.push({ result, index, ...scored })
  })
  return full.length > 0 ? toHits(full, false) : toHits(some, true)
}

/** Apply audience scope before ranking and limiting results. */
export function resultsForArea(
  results: readonly DocsSearchResult[],
  area: DocsArea | "all",
): readonly DocsSearchResult[] {
  return area === "all"
    ? results
    : results.filter((result) => (result.area ?? docsArea(result.href)) === area)
}

// Rank independently so one area cannot crowd the other out of the shortlist.
// Fall back to partial matches only when neither area has a full match.
export function groupedDocsSearch(query: string, results: readonly DocsSearchResult[]) {
  const groups = (["app", "framework"] as const)
    .map((area) => ({
      area,
      label: area === "app" ? "Workspace" : "Framework",
      hits: filterDocsSearchResults(query, resultsForArea(results, area)).slice(0, 5),
    }))
    .filter((group) => group.hits.length > 0)
  const full = groups.filter((group) => !group.hits[0]?.partial)
  return full.length ? full : groups
}
