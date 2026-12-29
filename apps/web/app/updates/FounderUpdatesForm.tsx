"use client"

import posthog from "posthog-js"
import { type FormEvent, useEffect, useId, useRef, useState } from "react"
import { Button } from "../components/ui/Button"
import { track } from "../lib/analytics/client"
import { SIGNAL_EVENTS } from "../lib/analytics/events"
import { privacyRequested } from "../lib/analytics/privacy"
import {
  DISCLOSURE_VERSION,
  FOUNDER_UPDATES_DISCLOSURE,
  HONEYPOT_FIELD,
} from "../lib/growth/disclosure"

const ENDPOINT = "/api/growth/forms/founder-updates"

/** The server refuses a disclosure version other than its own, so a page left open
 *  across a change can only be refreshed; trying again would fail every time. */
const STALE = "stale_disclosure"

const FAILURE_MESSAGES: Readonly<Record<string, string>> = {
  [STALE]:
    "This page is out of date, so nothing was sent. Refresh it to read the current terms, then send it again. Refreshing clears the form, so copy your message first.",
  invalid_email: "That email address does not look right. Please check it and send again.",
  rate_limited: "Too many tries in a short time. Please wait a while and try again.",
}
const FAILURE_FALLBACK = "That did not go through. Please try again in a moment."

/** The PostHog id, only when the library is loaded and the visitor has not opted out. */
function distinctId(): string | undefined {
  try {
    return !privacyRequested() && posthog.__loaded && !posthog.has_opted_out_capturing()
      ? posthog.get_distinct_id()
      : undefined
  } catch {
    return undefined
  }
}

async function submit(payload: Record<string, unknown>): Promise<string | undefined> {
  try {
    const response = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    })
    const body: unknown = await response.json()
    if (response.ok) return undefined
    const code =
      typeof body === "object" && body !== null ? (body as { error?: unknown }).error : undefined
    return typeof code === "string" && code !== "" ? code : "network"
  } catch {
    return "network"
  }
}

export function FounderUpdatesForm() {
  const [email, setEmail] = useState("")
  const [message, setMessage] = useState("")
  const [trap, setTrap] = useState("")
  const [state, setState] = useState<"idle" | "sending" | "done" | "failed">("idle")
  const [failure, setFailure] = useState("")
  const errorId = useId()
  const emailRef = useRef<HTMLInputElement>(null)
  const statusRef = useRef<HTMLDivElement>(null)

  // Success removes the form, and with it the button that had focus.
  useEffect(() => {
    if (state === "done") statusRef.current?.focus()
  }, [state])

  const badEmail = state === "failed" && failure === "invalid_email"
  useEffect(() => {
    if (badEmail) emailRef.current?.focus()
  }, [badEmail])

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (state === "sending") return
    setState("sending")
    track(SIGNAL_EVENTS.siteFormSubmit, { form: "founder_updates" })
    const id = distinctId()
    const code = await submit({
      email,
      ...(message !== "" ? { message } : {}),
      [HONEYPOT_FIELD]: trap,
      disclosure_version: DISCLOSURE_VERSION,
      submission_id: crypto.randomUUID(),
      ...(id !== undefined ? { posthog_distinct_id: id } : {}),
    })
    if (code === undefined) {
      track(SIGNAL_EVENTS.siteFormSuccess, { form: "founder_updates" })
      setState("done")
    } else {
      track(SIGNAL_EVENTS.siteFormFail, { form: "founder_updates", failure_reason: code })
      setFailure(code)
      setState("failed")
    }
  }

  const field =
    "min-h-11 w-full rounded-control border border-rule-strong bg-page px-3 py-2 text-body-docs font-normal text-ink"
  // The live region is on the page from the start, so filling it is announced.
  return (
    <>
      <div
        ref={statusRef}
        role="status"
        tabIndex={-1}
        {...(state === "done" ? { "data-ui": "panel", className: "mt-8" } : {})}
      >
        {state === "done" ? "Thanks. Watch for a note from Brian." : null}
      </div>
      {state === "done" ? null : (
        <form
          onSubmit={onSubmit}
          data-ui="panel"
          className="ph-no-capture mt-8 flex flex-col gap-5"
        >
          <label className="flex flex-col gap-2 text-small font-semibold text-ink">
            Email
            <input
              ref={emailRef}
              type="email"
              name="email"
              required
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              {...(badEmail ? { "aria-invalid": true, "aria-describedby": errorId } : {})}
              className={field}
            />
          </label>
          <label className="flex flex-col gap-2 text-small font-semibold text-ink">
            What are you building? (optional)
            <textarea
              name="message"
              maxLength={1000}
              rows={4}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              className={`${field} resize-y`}
            />
          </label>
          <input
            type="text"
            name={HONEYPOT_FIELD}
            tabIndex={-1}
            autoComplete="off"
            aria-hidden="true"
            value={trap}
            onChange={(event) => setTrap(event.target.value)}
            style={{ position: "absolute", left: "-10000px", width: 1, height: 1, opacity: 0 }}
          />
          <div className="flex flex-col gap-4">
            {/* aria-disabled, not disabled: a disabled button drops keyboard focus.
                onSubmit ignores a second press. */}
            <Button
              type="submit"
              aria-disabled={state === "sending"}
              className="self-start aria-disabled:opacity-50"
            >
              Send me updates
            </Button>
            <p className="text-small text-ink-muted">
              {FOUNDER_UPDATES_DISCLOSURE} See the{" "}
              <a href="/privacy" className="text-ink underline underline-offset-3">
                privacy policy
              </a>
              .
            </p>
          </div>
          {state === "failed" ? (
            <div className="flex flex-col items-start gap-3">
              <p role="alert" id={errorId} className="text-small text-danger">
                {FAILURE_MESSAGES[failure] ?? FAILURE_FALLBACK}
              </p>
              {failure === STALE ? (
                <Button variant="secondary" onClick={() => window.location.reload()}>
                  Refresh page
                </Button>
              ) : null}
            </div>
          ) : null}
        </form>
      )}
    </>
  )
}
