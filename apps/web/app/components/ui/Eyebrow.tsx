import type { ReactNode } from "react"

type Tone = "muted" | "tint" | "panel"

interface EyebrowProps {
  readonly children: ReactNode
  /** muted on the page (default), tint (relay-ink) on a relay-tint surface, panel on the dark panel. */
  readonly tone?: Tone
  /** Optional; `string | undefined` so a CSS-module lookup can be passed straight through. */
  readonly className?: string | undefined
  /** Element to render; use `"span"` where a `<p>` is invalid, such as inside `<summary>`. */
  readonly as?: "p" | "span"
}

/**
 * A small muted label, in plain sentence case (ui.css). The family uses no
 * eyebrows, so do not put one above a heading; the remaining uses go as each
 * page is redesigned.
 */
export function Eyebrow({ children, tone = "muted", className, as: Tag = "p" }: EyebrowProps) {
  return (
    <Tag data-ui="eyebrow" data-tone={tone} {...(className ? { className } : {})}>
      {children}
    </Tag>
  )
}
