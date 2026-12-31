import type { ReactNode } from "react"
import { SideBySide, SideBySidePane } from "./SideBySide"

interface BeforeAfterProps {
  readonly before: ReactNode
  readonly after: ReactNode
  readonly beforeLabel?: string
  readonly afterLabel?: string
}

/** Two versions of one moment. */
export function BeforeAfter({
  before,
  after,
  beforeLabel = "Before",
  afterLabel = "After",
}: BeforeAfterProps) {
  return (
    <SideBySide>
      <SideBySidePane label={beforeLabel}>{before}</SideBySidePane>
      <SideBySidePane label={afterLabel}>{after}</SideBySidePane>
    </SideBySide>
  )
}
