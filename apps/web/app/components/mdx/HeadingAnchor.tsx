"use client"

import { CopyStatus, useCopyFeedback } from "../copy-feedback"

/**
 * The self-link after an H2/H3: it moves to the section (updating the URL
 * hash) and copies the section's URL. With a mouse it is a `#` shown on hover
 * or focus; on touch the heading itself is the target and no `#` is drawn
 * (prose.css [data-heading-anchor]). It takes no space in either case.
 */
export function HeadingAnchor({ id, label }: { readonly id: string; readonly label: string }) {
  const { state, copy } = useCopyFeedback()
  return (
    <span data-heading-anchor>
      <a
        href={`#${id}`}
        onClick={() => {
          void copy(`${window.location.origin}${window.location.pathname}#${id}`)
        }}
      >
        <span aria-hidden>#</span>
        <span className="sr-only">Copy link to section: {label}</span>
      </a>
      <CopyStatus
        state={state}
        messages={{ idle: "", copied: "Link copied", error: "Copy failed" }}
      />
    </span>
  )
}
