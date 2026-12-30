import type { ReactNode } from "react"

/** One transparent pixel. */
const NOTHING = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"

/**
 * An image the page shows below 768px only. There it can load at once; from 768px up,
 * where it is hidden, a browser would fetch an eager image all the same, so it is given
 * nothing to fetch.
 */
export function PhonePicture({ children }: { readonly children: ReactNode }) {
  return (
    <picture>
      <source media="(min-width: 48rem)" srcSet={NOTHING} />
      {children}
    </picture>
  )
}
