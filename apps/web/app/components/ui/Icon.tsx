import type { ReactNode, SVGProps } from "react"

/* Drawn for this site on a 24px grid, with the round corners and the metaphors
   of the symbols Agent Workspace uses. The app's own symbols are Apple's and
   may not be reused on the web. */
const SPEAKER = <path fill="currentColor" d="M4 9.5v5h3.5L12 18.5V5.5L7.5 9.5z" />
const GLYPHS = {
  hash: <path d="M6 9h14M4 15h14M10 4L7 20M17 4l-3 16" />,
  window: (
    <>
      <rect x="3" y="4.5" width="18" height="15" rx="3.5" />
      <path d="M9 4.5v15M5.6 8h1.2M5.6 10.5h1.2" />
    </>
  ),
  agents: (
    <>
      <circle cx="8" cy="8" r="4" />
      <path d="M1 21v-2a6 5 0 0 1 6-5h2a6 5 0 0 1 6 5v2M16 4a4 4 0 0 1 0 8m2 2a6 5 0 0 1 5 5v2" />
    </>
  ),
  download: (
    <path d="M12 3.5v11m-4.5-4.5 4.5 4.5 4.5-4.5M4.5 16.5V18A2.5 2.5 0 0 0 7 20.5h10a2.5 2.5 0 0 0 2.5-2.5v-1.5" />
  ),
  upload: (
    <path d="M12 14.5v-11M7.5 8 12 3.5 16.5 8M4.5 16.5V18A2.5 2.5 0 0 0 7 20.5h10a2.5 2.5 0 0 0 2.5-2.5v-1.5" />
  ),
  phone: (
    <>
      <rect x="6.5" y="2" width="11" height="20" rx="3" />
      <path d="M10.5 5h3" />
    </>
  ),
  code: <path d="m6 7-5 5 5 5m12-10 5 5-5 5M14 4l-4 16" />,
  folder: (
    <path d="M3 17.5V6.8A1.8 1.8 0 0 1 4.8 5h4.3l2.2 2.5h7.9A1.8 1.8 0 0 1 21 9.3v8.2a1.8 1.8 0 0 1-1.8 1.8H4.8A1.8 1.8 0 0 1 3 17.5Z" />
  ),
  terminal: (
    <>
      <rect x="2.5" y="4" width="19" height="16" rx="3.5" />
      <path d="m7 9.5 3 2.5-3 2.5M12.5 15H17" />
    </>
  ),
  settings: (
    <>
      <path d="M10.5 5.2 10.8 2.9h2.4l.3 2.3 2.3.9 1.8-1.4 1.7 1.7-1.4 1.8.9 2.3 2.3.3v2.4l-2.3.3-.9 2.3 1.4 1.8-1.7 1.7-1.8-1.4-2.3.9-.3 2.3h-2.4l-.3-2.3-2.3-.9-1.8 1.4-1.7-1.7 1.4-1.8-.9-2.3-2.3-.3v-2.4l2.3-.3.9-2.3-1.4-1.8 1.7-1.7 1.8 1.4Z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  star: <path d="m12 2 3 6.5 7 1-5 5 1.2 7L12 18l-6.2 3.5 1.2-7-5-5 7-1z" />,

  copy: (
    <>
      <rect x="8.5" y="8.5" width="12" height="12" rx="2.5" />
      <path d="M5.5 15.5a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2" />
    </>
  ),
  check: <polyline points="20 6 9 17 4 12" />,
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </>
  ),
  filter: <path d="M4 7h16M7 12h10M10 17h4" />,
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
  bothWays: <path d="M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4" />,
  chevronRight: <path d="m9 6 6 6-6 6" />,
  chevronLeft: <path d="m15 6-6 6 6 6" />,
  first: <path d="M6 5v14m12-13-8 6 8 6" />,
  last: <path d="M18 5v14M6 6l8 6-8 6" />,
  play: (
    <path
      fill="currentColor"
      d="M8 6.2v11.6a1 1 0 0 0 1.5.86l9.6-5.8a1 1 0 0 0 0-1.72L9.5 5.34A1 1 0 0 0 8 6.2Z"
    />
  ),
  pause: (
    <>
      <rect fill="currentColor" x="7" y="5.5" width="3.5" height="13" rx="1" />
      <rect fill="currentColor" x="13.5" y="5.5" width="3.5" height="13" rx="1" />
    </>
  ),
  subtitles: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path d="M7 15h6M16 15h1M7 11.5h2M12 11.5h5" />
    </>
  ),
  subtitlesOff: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path d="M4 20 20 4" />
    </>
  ),
  sound: (
    <>
      {SPEAKER}
      <path d="M15 9a4.2 4.2 0 0 1 0 6M17.5 6.5a7.8 7.8 0 0 1 0 11" />
    </>
  ),
  soundOff: (
    <>
      {SPEAKER}
      <path d="m15.5 9.5 5 5M20.5 9.5l-5 5" />
    </>
  ),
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
      <path d="M7.5 3h6l5 5v11a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" />
      <path d="M13.5 3v3.5A1.5 1.5 0 0 0 15 8h3.5M9 13h6M9 16.5h4" />
    </>
  ),
  chat: (
    <path d="M12 4.5c4.7 0 8.5 3.1 8.5 7s-3.8 7-8.5 7c-1 0-2-.15-2.9-.4L5 19.5l.9-3.3c-1.5-1.2-2.4-2.9-2.4-4.7 0-3.9 3.8-7 8.5-7Z" />
  ),
  newChat: (
    <>
      <path d="M11 4.5H7a3 3 0 0 0-3 3V17a3 3 0 0 0 3 3h9.5a3 3 0 0 0 3-3v-4" />
      <path d="M18.2 3.6a1.77 1.77 0 0 1 2.5 2.5l-8.2 8.2-3.3.8.8-3.3Z" />
    </>
  ),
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
