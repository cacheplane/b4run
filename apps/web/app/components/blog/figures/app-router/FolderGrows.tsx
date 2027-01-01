"use client"

import figures from "../figures.module.css"
import { SideBySide, SideBySidePane } from "../SideBySide"
import { StepperControls, useStepper } from "../Stepper"
import styles from "./app-router.module.css"
import { FOLDER_COPY as COPY, FOLDER_STAGES } from "./scenario"

/** The route's folder one file at a time, beside the request the model got for it. */
export function FolderGrows() {
  const stepper = useStepper(FOLDER_STAGES.length)
  const stage = FOLDER_STAGES[stepper.index]
  if (!stage) return null
  return (
    <>
      <SideBySide>
        <SideBySidePane label={COPY.folder}>
          <ul className={styles.files}>
            {stage.files.map(({ path, added }) => (
              <li key={path} data-added={added || undefined}>
                <code>{path}</code> <small>{added ? COPY.added : COPY.unchanged}</small>
              </li>
            ))}
          </ul>
        </SideBySidePane>
        <SideBySidePane label={COPY.request}>
          <div className={styles.request}>
            <div data-row data-tone="highlight" className={figures.statusRow}>
              <span>{stage.summary}</span>
            </div>
            <dl className={styles.fields}>
              <div>
                <dt>{COPY.tools}</dt>
                {stage.tools.length === 0 && <dd>{COPY.noTools}</dd>}
                {stage.tools.map(({ name, description }) => (
                  <dd key={name} data-added={description !== undefined || undefined}>
                    {name}
                    {description !== undefined && (
                      <>
                        {" "}
                        <small>{COPY.added}</small>
                        <span>{description}</span>
                      </>
                    )}
                  </dd>
                ))}
              </div>
              <div>
                <dt>{COPY.prompt}</dt>
                {stage.prompt.map(({ name, text }) => (
                  <dd key={name} data-added={text !== undefined || undefined}>
                    {name}
                    {text !== undefined && (
                      <>
                        {" "}
                        <small>{COPY.added}</small>
                        <span>{text}</span>
                      </>
                    )}
                  </dd>
                ))}
              </div>
            </dl>
          </div>
        </SideBySidePane>
      </SideBySide>
      <StepperControls stepper={stepper} label={`${stage.title}. ${stage.summary}.`} />
    </>
  )
}
