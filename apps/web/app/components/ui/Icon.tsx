import type { ReactNode, SVGProps } from "react"

const GLYPHS = {
  copy: (
    <>
      <rect x="9" y="9" width="13" height="13" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </>
  ),
  check: <polyline points="20 6 9 17 4 12" />,
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </>
  ),
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  close: <path d="M6 6l12 12M6 18L18 6" />,
  arrowRight: (
    <>
      <path d="M5 12h14" />
      <path d="m13 6 6 6-6 6" />
    </>
  ),
  arrowLeft: (
    <>
      <path d="M19 12H5" />
      <path d="m11 6-6 6 6 6" />
    </>
  ),
  /** ui.css draws this one after off-site links (--glyph-arrow-up-right). */
  arrowUpRight: <path d="M7 17 17 7M8 7h9v9" />,
  play: <path fill="currentColor" d="M8 5.5v13l10.5-6.5Z" />,
  chevronRight: <path d="m9 6 6 6-6 6" />,
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </>
  ),
  tip: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m8 12 3 3 5-6" />
    </>
  ),
  warn: (
    <>
      <path d="M12 4 2.5 20h19Z" />
      <path d="M12 10v4M12 17h.01" />
    </>
  ),
  danger: (
    <>
      <path d="M8.3 3h7.4L21 8.3v7.4L15.7 21H8.3L3 15.7V8.3Z" />
      <path d="M12 8v5M12 16h.01" />
    </>
  ),
  more: <path strokeWidth="3" d="M5 12h.01M12 12h.01M19 12h.01" />,
  page: (
    <>
      <path d="M14 3H6v18h12V7Z" />
      <path d="M14 3v4h4M9 12h6M9 16h4" />
    </>
  ),
  chat: <path d="M21 12a8 8 0 0 1-8 8H4l2-3.5A8 8 0 1 1 21 12Z" />,
  pencil: <path d="m15 5 4 4L8 20H4v-4ZM12.5 7.5l4 4" />,
} satisfies Record<string, ReactNode>

export type IconName = keyof typeof GLYPHS

export const ICON_NAMES = Object.keys(GLYPHS) as readonly IconName[]

interface IconProps extends Omit<SVGProps<SVGSVGElement>, "name"> {
  readonly name: IconName
  /** sm = 16px, md = 20px. Stroke is 1.5 at both sizes. */
  readonly size?: "sm" | "md"
}

/** Decorative by default; give the parent control its accessible name. */
export function Icon({ name, size = "sm", ...rest }: IconProps) {
  return (
    <svg
      data-ui="icon"
      data-size={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {GLYPHS[name]}
    </svg>
  )
}
