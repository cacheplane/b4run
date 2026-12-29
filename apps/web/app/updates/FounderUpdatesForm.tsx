"use client"

import posthog from "posthog-js"
import { type FormEvent, useState } from "react"
import { Button } from "../components/ui/Button"
import { track } from "../lib/analytics/client"
import { SIGNAL_EVENTS } from "../lib/analytics/events"
import {
  DISCLOSURE_VERSION,
  FOUNDER_UPDATES_DISCLOSURE,
  HONEYPOT_FIELD,
} from "../lib/growth/disclosure"

const ENDPOINT = "/api/growth/forms/founder-updates"

/** The PostHog id, only when the library is loaded and the visitor has not opted out. */
function distinctId(): string | undefined {
  try {
    return posthog.__loaded && !posthog.has_opted_out_capturing()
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

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (state === "sending") return
    setState("sending")
    track(SIGNAL_EVENTS.siteFormSubmit, { form: "founder_updates" })
    const id = distinctId()
    const failure = await submit({
      email,
      ...(message !== "" ? { message } : {}),
      [HONEYPOT_FIELD]: trap,
      disclosure_version: DISCLOSURE_VERSION,
      submission_id: crypto.randomUUID(),
      ...(id !== undefined ? { posthog_distinct_id: id } : {}),
    })
    if (failure === undefined) {
      track(SIGNAL_EVENTS.siteFormSuccess, { form: "founder_updates" })
      setState("done")
    } else {
      track(SIGNAL_EVENTS.siteFormFail, { form: "founder_updates", failure_reason: failure })
      setState("failed")
    }
  }

  if (state === "done") {
    return (
      <p role="status" className="mt-8 text-ink">
        Thanks. Watch for a note from Brian.
      </p>
    )
  }

  const field =
    "min-h-11 w-full rounded-control border border-rule-strong bg-page px-3 py-2 text-body-docs font-normal text-ink"
  return (
    <form
      onSubmit={onSubmit}
      data-ui="panel"
      className="mt-8 flex max-w-(--prose-max) flex-col gap-5"
    >
      <label className="flex flex-col gap-2 text-small font-semibold text-ink">
        Email
        <input
          type="email"
          name="email"
          required
          autoComplete="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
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
          className={field}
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
        <Button type="submit" disabled={state === "sending"} className="self-start">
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
        <p role="alert" className="text-small text-danger">
          That did not go through. Please try again in a moment.
        </p>
      ) : null}
    </form>
  )
}
