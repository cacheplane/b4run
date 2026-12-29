"use client"

import { CopyStatus, useCopyFeedback } from "../copy-feedback"

/**
 * The self-link beside an H2/H3, a sibling of the heading so neither the
 * heading's name nor its text includes it. It moves to the section (updating
 * the URL hash) and copies the section's URL. The `#` always shows on touch,
 * and on hover or focus with a pointer (prose.css [data-heading-row]).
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
        <span className="sr-only">Link to section: {label}</span>
      </a>
      <CopyStatus
        state={state}
        messages={{ idle: "", copied: "Link copied", error: "Copy failed" }}
      />
    </span>
  )
}
