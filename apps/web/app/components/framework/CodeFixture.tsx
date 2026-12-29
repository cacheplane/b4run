import "server-only"
import { type CSSProperties, Fragment, type JSX } from "react"
import { createHighlighter } from "shiki"
import { COLOR } from "../../../lib/design-tokens"
import { syntaxClassesFor } from "../../../lib/shiki-classes"
import { B4_THEME } from "../../../lib/shiki-theme"
import { CodeFixturePanel } from "./CodeFixturePanel"
import { type Fixture, type FixtureId, fixture } from "./fixtures"

const LANGUAGES = { ts: "typescript", bash: "bash", http: "http" } as const

const highlighter = createHighlighter({
  langs: Object.values(LANGUAGES),
  themes: [B4_THEME],
})

/** A token's syntax class, or its inline colour when the theme has no class for it. */
function paint(
  color: string = COLOR["panel-ink"],
): { className: string } | { style: CSSProperties } {
  const classes = syntaxClassesFor(`color:${color}`)
  return classes ? { className: classes.join(" ") } : { style: { color } }
}

/** The file's coloured tokens, line by line. */
async function tokenize({ lang, source }: Fixture) {
  const shiki = await highlighter
  const read = (code: string) =>
    shiki.codeToTokens(code, { lang: LANGUAGES[lang], theme: B4_THEME.name }).tokens
  if (lang !== "http") return read(source)
  // The HTTP grammar takes everything after a request's body for more body, so
  // each request in the listing is read on its own.
  return source.split("\n\n").flatMap((block, i) => (i > 0 ? [[], ...read(block)] : read(block)))
}

/** A terminal block copies its commands only; not every shell accepts a pasted comment. */
function copyTextOf({ lang, source }: Fixture): string {
  if (lang !== "bash") return source
  return source
    .split("\n")
    .filter((line) => !line.startsWith("#"))
    .join("\n")
    .trimEnd()
}

/** A fixture file as a highlighted panel, complete in the server's HTML. */
export async function CodeFixture({
  id,
  lines = [],
  label,
}: {
  readonly id: FixtureId
  /** 1-based lines to highlight. */
  readonly lines?: readonly number[]
  /** The region's accessible name, when the file name alone would repeat another panel's. */
  readonly label?: string
}): Promise<JSX.Element> {
  const file = fixture(id)
  const tokens = await tokenize(file)
  const missing = lines.find((line) => tokens[line - 1] === undefined)
  if (missing !== undefined) throw new Error(`The "${id}" fixture has no line ${missing}`)
  return (
    <CodeFixturePanel
      title={file.title}
      label={label ?? file.title}
      language={file.lang}
      copyText={copyTextOf(file)}
      {...(id === "qs-tool" ? { wrapped: true } : {})}
      {...(id === "qs-create" ? { installSurface: "framework" as const } : {})}
    >
      <code>
        {tokens.map((line, index) => (
          // The newline keeps selected text on separate lines; the grid around it draws none.
          // biome-ignore lint/suspicious/noArrayIndexKey: lines are positional
          <Fragment key={index}>
            {index > 0 ? "\n" : null}
            <span
              data-line=""
              {...(lines.includes(index + 1) ? { "data-highlighted-line": "" } : {})}
            >
              {line.length === 0
                ? " "
                : line.map((token) => (
                    <span key={token.offset} {...paint(token.color)}>
                      {token.content}
                    </span>
                  ))}
            </span>
          </Fragment>
        ))}
      </code>
    </CodeFixturePanel>
  )
}
