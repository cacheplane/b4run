"use client"

import figures from "../figures.module.css"
import { SideBySide, SideBySidePane } from "../SideBySide"
import { StepperControls, useStepper } from "../Stepper"
import styles from "./eve-shape.module.css"
import {
  APPROVAL,
  CONVERSATION,
  COPY,
  type Line,
  OPENING_APPROVAL,
  OPENING_CONVERSATION,
  type RestartMoment,
} from "./scenario"

function Lines({ lines }: { readonly lines: readonly Line[] }) {
  return (
    <dl className={styles.lines}>
      {lines.map(({ term, text, tone, note }, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a fixed recording, and terms repeat.
        <div key={index} {...(tone ? { "data-tone": tone } : {})}>
          <dt>
            {term}
            {note ? <small>{note}</small> : null}
          </dt>
          <dd>{text}</dd>
        </div>
      ))}
    </dl>
  )
}

function Moment({ pid, server, disk, diskLabel }: RestartMoment & { readonly diskLabel: string }) {
  return (
    <SideBySide>
      <SideBySidePane label={COPY.server}>
        <div className={figures.statusRow} {...(pid === undefined ? {} : { "data-tone": "ok" })}>
          <span>{pid === undefined ? COPY.noProcess : COPY.process(pid)}</span>
          <small>{pid === undefined ? COPY.stopped : COPY.running}</small>
        </div>
        <Lines lines={server} />
      </SideBySidePane>
      <SideBySidePane label={diskLabel}>
        <Lines lines={disk} />
      </SideBySidePane>
    </SideBySide>
  )
}

interface RestartStepsProps {
  readonly moments: readonly RestartMoment[]
  readonly opening: number
  readonly diskLabel: string
}

/** A server process beside what is on disk, one recorded moment at a time. */
function RestartSteps({ moments, opening, diskLabel }: RestartStepsProps) {
  const stepper = useStepper(moments.length, opening)
  return (
    <>
      {/* Every moment takes the same grid cell, so the buttons below stay put. */}
      <div className={styles.moments}>
        {moments.map((moment, index) => (
          <div
            key={moment.id}
            data-moment={moment.id}
            {...(index === stepper.index ? {} : { "data-hidden": "", "aria-hidden": true })}
          >
            <Moment {...moment} diskLabel={diskLabel} />
          </div>
        ))}
      </div>
      <StepperControls stepper={stepper} label={moments[stepper.index]?.title ?? ""} />
    </>
  )
}

/** One conversation, continued by a process that did not start it. */
export function ConversationRestart() {
  return (
    <RestartSteps moments={CONVERSATION} opening={OPENING_CONVERSATION} diskLabel={COPY.store} />
  )
}

/** One approval, asked by a process that was killed and answered through the next. */
export function ApprovalRestart() {
  return <RestartSteps moments={APPROVAL} opening={OPENING_APPROVAL} diskLabel={COPY.disk} />
}
