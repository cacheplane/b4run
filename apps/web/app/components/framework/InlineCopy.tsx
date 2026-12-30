import { Fragment } from "react"

/** "AG-UI" stays on one line; a browser may break it after the hyphen. */
const words = (text: string) =>
  text.split(/(AG-UI)/).map((part, index) =>
    index % 2 === 1 ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: parts are positional
      <span key={index} className="whitespace-nowrap">
        {part}
      </span>
    ) : (
      part
    ),
  )

/** Copy with `code` in backticks, so a sentence can stay one string in the data files. */
export function InlineCopy({ text }: { readonly text: string }) {
  return text.split("`").map((part, index) =>
    index % 2 === 1 ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: parts are positional
      <code key={index}>{part}</code>
    ) : (
      // biome-ignore lint/suspicious/noArrayIndexKey: parts are positional
      <Fragment key={index}>{words(part)}</Fragment>
    ),
  )
}
