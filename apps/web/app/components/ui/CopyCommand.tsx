"use client"

import { track } from "../../lib/analytics/client"
import { SIGNAL_EVENTS, type SignalSurface } from "../../lib/analytics/events"
import { CopyStatus, useCopyFeedback } from "../copy-feedback"
import { Icon } from "./Icon"

interface CopyCommandProps {
  readonly command: string
  /** light on the page (default); dark on the code panel (blog CTA, homepage takeaway). */
  readonly variant?: "light" | "dark"
  readonly className?: string
  /** Where the chip sits; when set, a copy is reported as an install signal. */
  readonly surface?: SignalSurface
}

/**
 * The `$ command` chip. The whole chip is the copy button (the icon alone was
 * a 21px target); the result shows beneath it, out of flow, and is announced.
 * Presentation lives in ui.css under `[data-ui="copy-command"]`.
 */
export function CopyCommand({ command, variant = "light", className, surface }: CopyCommandProps) {
  const { state, copy } = useCopyFeedback()
  const copied = state === "copied"

  return (
    <span data-ui="copy-command" data-variant={variant} {...(className ? { className } : {})}>
      <button
        type="button"
        onClick={async () => {
          if (surface) track(SIGNAL_EVENTS.siteInstallCommandCopyClick, { surface })
          if ((await copy(command)) && surface)
            track(SIGNAL_EVENTS.siteInstallCommandCopied, { surface })
        }}
        data-copied={copied}
        aria-label={`Copy command: ${command}`}
      >
        {/* It can scroll on a phone; -1 keeps it from becoming a second tab stop. */}
        <span tabIndex={-1}>
          <span>$</span> {command}
        </span>
        <span aria-hidden>
          <Icon name={copied ? "check" : "copy"} />
        </span>
      </button>
      <CopyStatus state={state} />
    </span>
  )
}
