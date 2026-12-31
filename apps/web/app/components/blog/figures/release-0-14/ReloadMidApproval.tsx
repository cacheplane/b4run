"use client"

import figures from "../figures.module.css"
import { SideBySide, SideBySidePane } from "../SideBySide"
import { StepperControls, useStepper } from "../Stepper"
import styles from "./release-0-14.module.css"
import {
  type Approval,
  RELOAD_COPY as COPY,
  OPENING_MOMENT,
  RELOAD_MOMENTS,
  type ReloadMoment,
} from "./scenario"

/** A note beside a call that has not settled, so its state is not only a dot. */
const NOTES: Readonly<Record<string, string>> = {
  running: COPY.running,
  awaiting: COPY.awaiting,
}

/** The approval card as a picture: its buttons are named in text. */
function ApprovalPicture({ title, rows, offersAlways }: Approval) {
  return (
    <div data-approval className={styles.approval}>
      <p>
        <b>{title}</b>
      </p>
      <dl>
        {rows.map(({ key, value }) => (
          <div key={key}>
            <dt>{key}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <p>{COPY.answers(offersAlways)}</p>
    </div>
  )
}

function Moment({ events, received, chat }: ReloadMoment) {
  return (
    <SideBySide>
      <SideBySidePane label={COPY.events}>
        {received === 0 ? (
          <p className={styles.empty}>{COPY.noEvents}</p>
        ) : (
          <>
            <ol className={styles.events}>
              {events.map(({ type, detail }, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a fixed recording, and events repeat.
                <li key={index}>
                  <b>{type}</b> {detail.join(" · ")}
                </li>
              ))}
            </ol>
            <p className={styles.counted}>{COPY.counted(events.length, received)}</p>
          </>
        )}
      </SideBySidePane>
      <SideBySidePane label={COPY.chat}>
        {chat.items.length === 0 ? (
          <p className={styles.empty}>{COPY.emptyChat}</p>
        ) : (
          <div className={styles.chat}>
            <p>
              <b>{COPY.asked}:</b> {COPY.prompt}
            </p>
            {chat.items.map(({ row, status }) => (
              <div
                key={row}
                data-row
                className={figures.statusRow}
                {...(status === "done" ? { "data-tone": "ok" } : {})}
              >
                <span>{row}</span>
                {NOTES[status] ? <small>{NOTES[status]}</small> : null}
              </div>
            ))}
            {chat.approval ? <ApprovalPicture {...chat.approval} /> : null}
            {chat.reply ? (
              <p>
                <b>{COPY.replied}:</b> {chat.reply}
              </p>
            ) : null}
          </div>
        )}
      </SideBySidePane>
    </SideBySide>
  )
}

/** One recorded run that stops for approval, loses its page, and is replayed. */
export function ReloadMidApproval() {
  const stepper = useStepper(RELOAD_MOMENTS.length, OPENING_MOMENT)
  return (
    <>
      {/* Every moment takes the same grid cell, so the buttons below stay put. */}
      <div className={styles.moments}>
        {RELOAD_MOMENTS.map((moment, index) => (
          <div
            key={moment.id}
            data-moment={moment.id}
            {...(index === stepper.index ? {} : { "data-hidden": "", "aria-hidden": true })}
          >
            <Moment {...moment} />
          </div>
        ))}
      </div>
      <StepperControls stepper={stepper} label={RELOAD_MOMENTS[stepper.index]?.title ?? ""} />
    </>
  )
}
