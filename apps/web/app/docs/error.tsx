"use client"

import { useEffect, useRef } from "react"
import { Button } from "../components/ui/Button"

/** An article that fails to render. The docs layout is outside this boundary,
 *  so the sidebar and search still work. */
export default function DocsError({
  error,
  retry,
}: {
  readonly error: unknown
  readonly retry: () => void
}) {
  const headingRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    console.error(error)
  }, [error])
  // The article the reader was on is gone, and with it whatever had focus.
  useEffect(() => headingRef.current?.focus(), [])
  // A server error's digest matches the server's log; a thrown value may be anything.
  const digest =
    typeof error === "object" && error && "digest" in error && typeof error.digest === "string"
      ? error.digest
      : ""

  return (
    <div data-docs-error className="prose-b4">
      <h1 ref={headingRef} tabIndex={-1} className="outline-none">
        This page did not load.
      </h1>
      <p>Try again, or choose another page from the docs menu.</p>
      <Button type="button" onClick={() => retry()}>
        Try again
      </Button>
      {digest ? (
        <p className="mt-6 text-small text-ink-muted">
          Error ID: <code className="font-mono">{digest}</code>
        </p>
      ) : null}
    </div>
  )
}
