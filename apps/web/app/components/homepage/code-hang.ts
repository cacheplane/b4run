/**
 * The hanging indent for a wrapped code line. A line's text element carries
 * `data-hang={hangForHtml(html)}`, and app/styles/ui.css maps each value to
 * `padding-left: <n>ch; text-indent: -<n>ch`, so a continuation sits 4ch
 * deeper than the line's own indentation instead of at column 0.
 */

/** How much deeper than its line a continuation starts, in ch. */
export const HANG_STEP = 4
/** The deepest hang ui.css has a rule for, in ch. */
export const HANG_MAX = 20

/**
 * The hang for a line of highlighted HTML (highlightCode's spans): its leading
 * indentation plus HANG_STEP, in ch. A tab counts as 2. Only the leading
 * whitespace counts, and highlightCode never escapes whitespace, so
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
