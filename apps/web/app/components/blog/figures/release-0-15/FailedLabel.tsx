import { BeforeAfter } from "../BeforeAfter"
import figures from "../figures.module.css"
import { FAILED_LABEL } from "./scenario"

interface FailedRowProps {
  readonly row: string
  readonly status: string
}

function FailedRow({ row, status }: FailedRowProps) {
  return (
    <div data-row data-tone="danger" className={figures.statusRow}>
      <span>{row}</span>
      <small>{status}</small>
    </div>
  )
}

/** A failed call's row, without and with the tool's own `display.failed`. */
export function FailedLabel() {
  const { before, after, beforeLabel, afterLabel } = FAILED_LABEL
  return (
    <BeforeAfter
      beforeLabel={beforeLabel}
      afterLabel={afterLabel}
      before={<FailedRow {...before} />}
      after={<FailedRow {...after} />}
    />
  )
}
