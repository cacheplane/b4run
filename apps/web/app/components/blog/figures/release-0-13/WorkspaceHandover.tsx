"use client"

import figures from "../figures.module.css"
import { SideBySide, SideBySidePane } from "../SideBySide"
import { StepperControls, useStepper } from "../Stepper"
import { Facts } from "./Facts"
import styles from "./release-0-13.module.css"
import { HANDOVER_COPY as COPY, HANDOVER, OPENING_STEP } from "./scenario"

/** A recorded handover, request by request: files in, one refusal, a run, files out. */
export function WorkspaceHandover() {
  const stepper = useStepper(HANDOVER.length, OPENING_STEP)
  const step = HANDOVER[stepper.index]
  if (!step) return null
  return (
    <>
      <SideBySide>
        <SideBySidePane label={COPY.requests}>
          <ol className={styles.requests}>
            {HANDOVER.map(({ caller, request, status }, index) => (
              <li
                key={`${caller} ${request}`}
                aria-current={index === stepper.index ? "step" : undefined}
              >
                <span>{caller}</span> <small>{status}</small> <code>{request}</code>
              </li>
            ))}
          </ol>
        </SideBySidePane>
        <SideBySidePane label={COPY.result}>
          <div data-row data-tone={step.tone} className={figures.statusRow}>
            <span>{step.row}</span>
            <small>{step.status}</small>
          </div>
          <Facts facts={step.facts} />
        </SideBySidePane>
      </SideBySide>
      <StepperControls stepper={stepper} label={`${step.caller}, ${step.status}. ${step.row}`} />
    </>
  )
}
