"use client"

import { useEffect, useRef } from "react"
import { Button } from "./ui/Button"
import { SiteLink } from "./ui/SiteLink"

interface ErrorPageProps {
  readonly error: unknown
  /** Fetches and renders the failed part of the page again. */
  readonly retry: () => void
}

/** Server errors carry a digest that matches the server's log; a thrown value may be anything. */
function digestOf(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("digest" in error)) return undefined
  return typeof error.digest === "string" && error.digest !== "" ? error.digest : undefined
}

/** An uncaught error, on the 404 page's layout. Rendered by error.tsx and global-error.tsx. */
export function ErrorPage({ error, retry }: ErrorPageProps) {
  const headingRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    console.error(error)
  }, [error])
  // The page the reader was on is gone, and with it whatever had focus.
  useEffect(() => headingRef.current?.focus(), [])

  const digest = digestOf(error)
  return (
    <main id="content" tabIndex={-1} data-error-page className="flex-1">
      <section data-ui="section">
        <div data-ui="container">
          <h1 ref={headingRef} tabIndex={-1} className="text-section outline-none">
            Something went wrong.
          </h1>
          <p className="mt-5 max-w-[48ch] text-lede text-ink-muted">
            This page hit an error and could not be shown. Try again, or start from the home page.
          </p>
          <ul className="mt-8 flex flex-col items-start gap-x-6 gap-y-2 md:flex-row md:flex-wrap md:items-center">
            <li>
              <Button onClick={retry}>Try again</Button>
            </li>
            <li>
              {/* A full load, not a client navigation: the app itself may be what failed. */}
              <a href="/" data-ui="text-link">
                Go to the home page
              </a>
            </li>
            <li>
              <SiteLink href="https://github.com/cacheplane/b4run/issues" data-ui="text-link">
                Report a problem
              </SiteLink>
            </li>
          </ul>
          {digest ? (
            <p className="mt-8 text-small text-ink-muted">
              Error ID: <code className="font-mono">{digest}</code>
            </p>
          ) : null}
        </div>
      </section>
    </main>
  )
}
