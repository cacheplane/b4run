"use client"

import type { CtaId } from "../lib/analytics/events"
import { CopyStatus, useCopyFeedback } from "./copy-feedback"
import { Button } from "./ui/Button"
import { Icon } from "./ui/Icon"

/** `docs` sits above an article; `page` is one of a marketing page's own actions. */
export type CopyPromptVariant = "hero" | "docs" | "page"

interface Props {
  readonly prompt: string
  readonly label?: string
  readonly variant?: CopyPromptVariant
  readonly ariaLabel?: string
  readonly ctaId?: CtaId
}

export function CopyPromptButton({
  prompt,
  label = "Copy prompt",
  variant = "hero",
  ariaLabel,
  ctaId = "docs_prompt_copy",
}: Props) {
  const { state, copy } = useCopyFeedback()
  const copied = state === "copied"

  const isDocs = variant === "docs"
  return (
    <span className="inline-flex flex-wrap items-center gap-x-3">
      <Button
        onClick={() => void copy(prompt)}
        variant={variant === "hero" ? "primary" : "secondary"}
        {...(isDocs ? { size: "sm" as const, className: "mb-4" } : {})}
        aria-label={ariaLabel ?? `${label} to clipboard`}
        data-cta-id={ctaId}
      >
        <Icon name={copied ? "check" : "copy"} />
        {copied ? "Copied" : label}
      </Button>
      {/* The button already shows success; failures are shown and announced here. */}
      <CopyStatus
        state={state}
        messages={{ idle: "", copied: "Prompt copied", error: "Copy failed" }}
        showSuccess={false}
        className={`text-micro ${isDocs ? "mb-4" : ""}`}
      />
    </span>
  )
}
