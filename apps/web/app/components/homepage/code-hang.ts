import { createElement, Fragment, type ReactNode } from "react"
/**
 * The hanging indent for a wrapped code line. A line's text element carries
 * `data-hang={hangFor(text)}`, and app/styles/ui.css maps each value to
 * `padding-left: <n>ch; text-indent: -<n>ch`, so a continuation sits 4ch
 * deeper than the line's own indentation instead of at column 0.
 */

/** How much deeper than its line a continuation starts, in ch. */
export const HANG_STEP = 4
/** The deepest hang ui.css has a rule for, in ch. */
export const HANG_MAX = 20

/** The line's leading indentation plus HANG_STEP, in ch. A tab counts as 2. */
export function hangFor(text: string): number {
  let columns = 0
  for (const character of text) {
    if (character === " ") columns += 1
    else if (character === "\t") columns += 2
    else break
  }
  return Math.min(columns + HANG_STEP, HANG_MAX)
}

/**
 * The hang for a line of highlighted HTML (highlightCode's spans). Only the
 * leading whitespace counts, and highlightCode never escapes whitespace, so
 * this reads the text between tags until the first other character. It builds
 * no string from the HTML; it only counts.
 */
export function hangForHtml(html: string): number {
  let columns = 0
  let inTag = false
  for (const character of html) {
    if (inTag) {
      if (character === ">") inTag = false
    } else if (character === "<") {
      inTag = true
    } else if (character === " ") {
      columns += 1
    } else if (character === "\t") {
      columns += 2
    } else {
      break
    }
  }
  return Math.min(columns + HANG_STEP, HANG_MAX)
}

/**
 * A shell command line ending in ` \` or ` .` shows the space before it as a
 * no-break space, so the last character never wraps onto a line of its own. Display
 * only: the command text itself keeps its ordinary space.
 */
export function keepContinuation(line: string): string {
  return line.replace(/ ([\\.])$/, "\u00a0$1")
}

/**
 * A browser may break a line after a hyphen, which leaves `--` alone at the end
 * of one. Flags stay whole: `--reporter=verbose` as one piece when it is short,
 * else just the name, so a long value can still wrap.
 */
export function keepFlags(text: string): ReactNode[] {
  const nodes: ReactNode[] = []
  let from = 0
  for (const match of text.matchAll(/--[a-z][^\s]*/gi)) {
    const name = /^--[\w-]+/.exec(match[0])?.[0] ?? match[0]
    const kept = match[0].length <= 22 ? match[0] : name
    nodes.push(
      text.slice(from, match.index),
      createElement("span", { key: match.index, className: "whitespace-nowrap" }, kept),
    )
    from = match.index + kept.length
  }
  return from === 0 ? [text] : [...nodes, text.slice(from)]
}

/** The path's last segment never breaks at its own hyphen (`charts/b4-app`). */
function keepHead(part: string): ReactNode[] {
  const head = /^[^ ]+/.exec(part)?.[0] ?? ""
  if (!head.includes("-") || head.length > 22) return [part]
  return [
    createElement("span", { key: "head", className: "whitespace-nowrap" }, head),
    part.slice(head.length),
  ]
}

/**
 * A long path or URL in a command (a registry reference on a phone) has no
 * space to break at, so `overflow-wrap: anywhere` splits it mid-word. A <wbr>
 * after each slash lets it break at a path segment instead; unlike a
 * zero-width space it adds nothing to the text a visitor selects or copies.
 */
export function withPathBreaks(line: string): ReactNode {
  if (!line.includes("/")) return line.includes("--") ? keepFlags(line) : line
  const parts = line.split("/")
  const last = parts.length - 1
  return parts.map((part, i) =>
    i < last
      ? createElement(Fragment, { key: i }, ...keepFlags(`${part}/`), createElement("wbr"))
      : createElement(Fragment, { key: i }, ...keepHead(part)),
  )
}
