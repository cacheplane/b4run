import type { ReactNode } from "react"
import { type Cover, coverFor } from "./post-covers"
import type { Post } from "./post-index"

/** The five colours a cover is drawn in. */
export interface CoverPalette {
  readonly ink: string
  readonly panel: string
  readonly surface: string
  readonly relay: string
  readonly tint: string
}

const PAGE_PALETTE: CoverPalette = {
  ink: "var(--color-ink)",
  panel: "var(--color-panel)",
  surface: "var(--color-surface)",
  relay: "var(--color-relay)",
  tint: "var(--color-relay-tint)",
}

/* Each motif fills a 320 by 120 box. The svg slices, so a wide card crops the top
   and bottom and a tall one the sides: the part that carries the motif sits in
   the middle 130 units, and what reaches the edges can lose them.

   They are plain functions of a palette, returning one <g>, because the share
   card draws them too: Satori has no CSS variables, and takes neither
   components nor fragments inside an svg. */

/** Stacked rows, one picked out. */
function records({ panel, surface, relay }: CoverPalette) {
  const rows = [
    { y: 4, width: 84 },
    { y: 28, width: 108 },
    { y: 52, width: 96 },
    { y: 76, width: 112 },
    { y: 100, width: 76 },
  ]
  return (
    <g>
      <rect width="320" height="120" fill={panel} />
      {rows.map(({ y, width }) => (
        <g key={y} fill={y === 52 ? relay : surface} fillOpacity={y === 52 ? 1 : 0.18}>
          <circle cx="110" cy={y + 8} r="8" />
          <rect x="126" y={y} width={width} height="16" rx="8" />
        </g>
      ))}
    </g>
  )
}

/** Sheets laid over each other, the front one filled. */
function stack({ ink, surface, relay, tint }: CoverPalette) {
  return (
    <g>
      <rect width="320" height="120" fill={tint} />
      <g fill={surface} stroke={ink} strokeWidth="2">
        <rect x="100" y="16" width="88" height="64" rx="10" />
        <rect x="116" y="28" width="88" height="64" rx="10" />
      </g>
      <rect x="132" y="40" width="88" height="64" rx="10" fill={ink} />
      <rect x="146" y="56" width="36" height="10" rx="5" fill={relay} />
      <rect x="146" y="76" width="56" height="6" rx="3" fill={surface} fillOpacity="0.4" />
    </g>
  )
}

/** Steps joined by a path that forks, with one branch taken. */
function flow({ panel, surface, relay }: CoverPalette) {
  return (
    <g>
      <rect width="320" height="120" fill={panel} />
      <g fill="none" strokeWidth="2">
        <path
          d="M112 60C136 60 132 84 160 84S184 60 208 60"
          stroke={surface}
          strokeOpacity="0.35"
        />
        <path d="M0 60H112C136 60 132 36 160 36S184 60 208 60H320" stroke={relay} />
      </g>
      <circle cx="112" cy="60" r="10" fill={surface} />
      <rect x="142" y="26" width="36" height="20" rx="10" fill={surface} />
      <rect
        x="142"
        y="74"
        width="36"
        height="20"
        rx="10"
        fill={panel}
        stroke={surface}
        strokeOpacity="0.35"
        strokeWidth="2"
      />
      <circle cx="208" cy="60" r="12" fill={relay} />
    </g>
  )
}

/** A field of cells, a few of them filled. */
function grid({ ink, surface, relay, tint }: CoverPalette) {
  const columns = [4, 36, 68, 100, 132, 164, 196, 228, 260, 292]
  const rows = [-16, 16, 48, 80, 112]
  const filled: Record<string, string> = {
    "100,16": ink,
    "132,48": ink,
    "164,48": relay,
    "196,48": ink,
    "196,80": ink,
  }
  return (
    <g>
      <rect width="320" height="120" fill={tint} />
      {rows.flatMap((y) =>
        columns.map((x) => (
          <rect
            key={`${x},${y}`}
            x={x}
            y={y}
            width="24"
            height="24"
            rx="6"
            fill={filled[`${x},${y}`] ?? surface}
          />
        )),
      )}
    </g>
  )
}

/** Rings round one point, with two bodies on them. */
function orbit({ panel, surface, relay }: CoverPalette) {
  return (
    <g>
      <rect width="320" height="120" fill={panel} />
      <g fill="none" stroke={surface} strokeWidth="1.5">
        <circle cx="160" cy="60" r="28" strokeOpacity="0.45" />
        <circle cx="160" cy="60" r="52" strokeOpacity="0.3" />
        <circle cx="160" cy="60" r="80" strokeOpacity="0.2" />
        <circle cx="160" cy="60" r="112" strokeOpacity="0.12" />
      </g>
      <circle cx="160" cy="60" r="12" fill={relay} />
      <circle cx="205" cy="34" r="5" fill={surface} />
      <circle cx="82" cy="78" r="6" fill={surface} />
    </g>
  )
}

/** Two halves that meet at a dot. */
function split({ panel, relay, tint }: CoverPalette) {
  return (
    <g>
      <rect width="320" height="120" fill={tint} />
      <rect x="160" width="160" height="120" fill={panel} />
      <circle cx="160" cy="60" r="20" fill={relay} />
    </g>
  )
}

const MOTIFS: Record<Cover, (palette: CoverPalette) => ReactNode> = {
  records,
  stack,
  flow,
  grid,
  orbit,
  split,
}

/** A cover's drawing, for an svg with a 320 by 120 viewBox. */
export function coverMotif(cover: Cover, palette: CoverPalette): ReactNode {
  return MOTIFS[cover](palette)
}

interface PostCoverProps {
  readonly post: Pick<Post, "slug" | "cover">
  /** `string | undefined` so a CSS-module lookup can be passed straight through. */
  readonly className?: string | undefined
}

/** A post's generated cover. Decoration: the title beside it says what the post is. */
export function PostCover({ post, className }: PostCoverProps) {
  const cover = coverFor(post)
  return (
    <svg
      viewBox="0 0 320 120"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      data-cover={cover}
      className={className}
    >
      {coverMotif(cover, PAGE_PALETTE)}
    </svg>
  )
}
