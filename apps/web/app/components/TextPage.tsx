import type { ReactNode } from "react"

/** A page of prose outside docs and the blog: the site container, so the text
 *  starts on the header's left edge, and the article column inside it. The last
 *  block drops its margin, so the gap to the footer is the section gap alone. */
export function TextPage({ children }: { readonly children: ReactNode }) {
  return (
    <main id="content" tabIndex={-1}>
      <div data-ui="section">
        <div data-ui="container">
          <div className="max-w-(--column-reading) [&>article>:last-child]:mb-0">{children}</div>
        </div>
      </div>
    </main>
  )
}
