import { Fragment, type ReactNode } from "react"

/** A path or signature may wrap after "/" or "(" before it breaks mid-name. */
export function breakable(label: string): ReactNode {
  const parts = label.split(/(?<=[/(])/)
  if (parts.length === 1) return label
  return parts.map((part, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: segments are positional
    <Fragment key={i}>
      {part}
      {i < parts.length - 1 ? <wbr /> : null}
    </Fragment>
  ))
}
