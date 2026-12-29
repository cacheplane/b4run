import type { ReactNode } from "react"
import { DocsCalloutLabel } from "../docs/DocsCalloutLabels"
import { Icon } from "../ui/Icon"

type CalloutType = "info" | "tip" | "warn" | "danger"

interface Props {
  /** `warning` is accepted as a synonym for `warn`. */
  readonly type?: CalloutType | "warning"
  readonly title?: string
  readonly children: ReactNode
}

/** The words a titled callout's colour and icon stand for, for screen readers. */
const SPOKEN: Partial<Record<CalloutType, string>> = { warn: "Warning: ", danger: "Danger: " }

/** An icon, one title and the text (`contents`: all three sit on the card's grid). Colours come from ui.css [data-callout-type]. */
export function Callout({ type = "info", title, children }: Props) {
  const tone = type === "warning" ? "warn" : type
  return (
    <aside data-callout-type={tone} className="my-6" role="note">
      <span data-callout-icon>
        <Icon name={tone} size="md" />
      </span>
      <div className="contents">
        {title ? (
          <p data-callout-label>
            {SPOKEN[tone] ? <span className="sr-only">{SPOKEN[tone]}</span> : null}
            {title}
          </p>
        ) : (
          <DocsCalloutLabel type={tone} />
        )}
        <div data-callout-body>{children}</div>
      </div>
    </aside>
  )
}
