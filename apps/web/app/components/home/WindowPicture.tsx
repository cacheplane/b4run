import { Fragment, type ReactNode } from "react"
import {
  APPROVAL,
  ApprovalCard,
  CountTiles,
  QuestionCard,
  ThreadRow,
  TrafficLights,
} from "./app-parts"
import ui from "./app-ui.module.css"
import styles from "./app-window.module.css"
import { AppGlyph, StateMark } from "./marks"

export const APP_WINDOW_LABEL =
  "Agent Workspace on a Mac. The sidebar counts two threads that need you, two working and one finished. A card asks to run npm run migrate in the support-bot project, with Allow once and Deny. In the open thread, Release checklist, the agent has added a greeting tool. A card over the message field shows its plan: it is on step three of four, running npm test. A Background panel lists a dev server at localhost:5173 and other running and ended tasks."

interface Doing {
  readonly text: string
  readonly seconds?: number
  readonly isCommand?: true
}

/** What the window shows at one moment of the run that ends in its finished picture. */
export interface Moment {
  /** Seconds until that picture. Every clock is set back by them. */
  readonly before: number
  /** The plan's step at work, from 0. */
  readonly step: number
  readonly doing: Doing
  /** The agent has written its reply. */
  readonly replied: boolean
  /** `npm test` has started, so it has a tile in Background. */
  readonly tested: boolean
  /** "Run the migration" has stopped to ask. */
  readonly asked: boolean
}

export const FINISHED: Moment = {
  before: 0,
  step: 2,
  doing: { text: "npm test", seconds: 41, isCommand: true },
  replied: true,
  tested: true,
  asked: true,
}

/** b4app ActivityTime.clock: 0:41, 12:48, 1:02:06. */
function clock(seconds: number) {
  const two = (value: number) => String(value).padStart(2, "0")
  const minutes = Math.floor(seconds / 60)
  const tail = two(seconds % 60)
  return minutes < 60
    ? `${minutes}:${tail}`
    : `${Math.floor(minutes / 60)}:${two(minutes % 60)}:${tail}`
}

function Sidebar({ moment }: { readonly moment: Moment }) {
  return (
    <div className={styles.sidebar}>
      <div className={styles.topRow}>
        <TrafficLights />
        <AppGlyph name="sidebar" />
      </div>
      <div className={styles.sidebarBody}>
        <div className={styles.newRow}>
          <span className={styles.newThread}>
            <AppGlyph name="plus" />
            New thread
            <span className={styles.shortcut}>
              <AppGlyph name="command" />N
            </span>
          </span>
          <span className={styles.viewOptions}>
            <AppGlyph name="lines" />
          </span>
        </div>
        <CountTiles needYou={moment.asked ? 2 : 1} working={moment.asked ? 2 : 3} />
        <ApprovalCard
          pointer={
            <svg
              className={styles.pointer}
              aria-hidden="true"
              width="24"
              height="31"
              viewBox="0 0 24 31"
            >
              <path
                d="M1 1v25l6.5-6.3 4.5 10 6-2.7-4.6-10H22Z"
                fill="var(--color-ink)"
                stroke="var(--color-page)"
                strokeWidth="1.7"
                strokeLinejoin="round"
              />
            </svg>
          }
        >
          <svg className={styles.trace} aria-hidden="true">
            {Array.from({ length: 16 }, (_, i) => {
              const gap = i * 0.75
              return (
                <rect
                  key={gap}
                  width="100%"
                  height="100%"
                  rx="12"
                  pathLength="100"
                  strokeDasharray={`0 ${gap} 0.76 ${99.24 - gap}`}
                  opacity={(i + 1) / 16}
                />
              )
            })}
          </svg>
        </ApprovalCard>
        <div className={styles.wideOnly} data-part="question">
          <QuestionCard />
        </div>
        <div className={`${styles.rows} ${styles.wideOnly}`}>
          <ThreadRow title="Hub retention question" state="finished" />
        </div>
        <div className={`${styles.rows} ${styles.working}`}>
          {moment.asked ? null : <ThreadRow title={APPROVAL.thread} state="working" />}
          <ThreadRow title="Release checklist" state="working" selected />
          <ThreadRow title="Pricing page research" state="working" />
        </div>
        <div className={`${styles.rows} ${styles.wideOnly}`}>
          <ThreadRow title="Flaky test triage" />
          <ThreadRow title="Landing copy pass" />
          <ThreadRow title="Scratch: regex help" />
        </div>
      </div>
      <div className={styles.profile}>
        <span className={styles.avatar}>
          SR
          <span />
        </span>
        <span className={styles.identity}>
          <span>Sam Rivera</span>
          <span>Coordinator connected</span>
        </span>
        <AppGlyph name="updown" />
      </div>
    </div>
  )
}

const PLAN = [
  "Read the release checklist",
  "Add the greeting tool",
  "Run the full test suite",
  "Draft the release notes",
] as const

/** The line under the step at work: the command in progress and its clock, or a word. */
function DoingRow({ text, seconds, isCommand }: Doing) {
  return (
    <span className={styles.doing} data-part={`doing ${text}`}>
      {isCommand ? <code>{text}</code> : <span>{text}</span>}
      {seconds === undefined ? null : <span>{clock(seconds)}</span>}
    </span>
  )
}

/** The open thread as the app draws it: its conversation, one card, one field. */
function Thread({ moment, code }: { readonly moment: Moment; readonly code: ReactNode }) {
  return (
    <div className={styles.thread}>
      <div className={`${styles.topRow} ${styles.searchRow}`}>
        <span className={styles.search}>
          <AppGlyph name="search" />
          <span>Search threads, environments, and commands</span>
          <span className={styles.keycaps}>
            <span>
              <AppGlyph name="command" />
            </span>
            <span>K</span>
          </span>
        </span>
      </div>
      <div className={styles.transcript}>
        <div className={`${styles.turn} ${styles.earlier}`}>
          <span className={styles.bubble}>What is left before the release?</span>
          <span className={styles.reply}>A greeting tool, a full test run and the notes.</span>
          <span className={styles.turnLine}>
            <AppGlyph name="check" />3 steps · 12s
            <AppGlyph name="forward" />
          </span>
        </div>
        <div className={styles.turn}>
          <span className={styles.bubble}>Add the tool, then get support-bot ready.</span>
          <span className={styles.reply} data-part="reply">
            The tool is in place. B4 reads its types, so the model gets a schema for it.
          </span>
          <div className={`${styles.code} ${styles.wideOnly}`} data-part="code">
            <span className={styles.codeHead}>
              <span>typescript</span>
              <span>Copy</span>
            </span>
            <pre>{code}</pre>
          </div>
        </div>
      </div>
      <div className={styles.dock}>
        <div className={`${styles.work} ${ui.edge}`}>
          {PLAN.map((step, index) => {
            const state = index < moment.step ? "done" : index === moment.step ? "running" : "todo"
            return (
              <Fragment key={step}>
                <span className={styles.step} data-state={state} data-part={step}>
                  {state === "done" ? (
                    <AppGlyph name="check" />
                  ) : state === "running" ? (
                    <StateMark state="working" turning />
                  ) : (
                    <span className={styles.todo} />
                  )}
                  {step}
                </span>
                {state === "running" ? <DoingRow {...moment.doing} /> : null}
              </Fragment>
            )
          })}
        </div>
        <span className={styles.field}>
          <span>Message</span>
          <span className={styles.picker}>
            Default model
            <AppGlyph name="chevron" />
          </span>
          <span className={styles.picker}>
            <AppGlyph name="shield" />
            <span className={styles.permission}>Permissions</span>
            <AppGlyph name="chevron" />
          </span>
          <span className={styles.stop}>
            <span />
          </span>
        </span>
      </div>
    </div>
  )
}

/* `seconds` is each clock in the finished picture. */
const RUNNING = [
  { seconds: 126, command: "npm run…ort 5173", url: "localhost:5173" },
  { seconds: 41, command: "npm test" },
  { seconds: 3726, caption: "Monitor", command: "gh run…it-status" },
  { seconds: 768, command: "tail -f…stem.log" },
] as const

const ENDED = [
  {
    outcome: "Completed",
    mark: "finished",
    command: "npm run build",
    lines: ["exit 0", "11 min. ago"],
  },
  {
    outcome: "Failed",
    mark: "failed",
    command: "npm run lint",
    lines: ["exit 1", "20 min. ago"],
  },
  {
    outcome: "Stopped",
    mark: "stopped",
    command: "python3…ver 8000",
    lines: ["31 min. ago"],
  },
  {
    outcome: "Completed",
    mark: "finished",
    command: "npm install",
    lines: ["exit 0", "42 min. ago"],
  },
] as const

function Background({ moment }: { readonly moment: Moment }) {
  return (
    <div className={styles.panel}>
      <div className={styles.topRow}>
        <span className={styles.panelTitle}>
          Background<span>{` · ${moment.tested ? 4 : 3} running`}</span>
        </span>
        <span className={styles.stopAll}>Stop all</span>
        <span className={styles.panelToggle}>
          <AppGlyph name="panel" />
        </span>
      </div>
      <div className={`${styles.grid} ${styles.running}`}>
        {RUNNING.map((task) => (
          <div key={task.command} className={styles.task} data-part={task.command}>
            <span className={styles.taskTop}>
              <StateMark state="working" />
              <span className={styles.taskStop}>
                <span />
              </span>
            </span>
            <span className={styles.clock}>{clock(Math.max(0, task.seconds - moment.before))}</span>
            {"caption" in task ? <span className={styles.caption}>{task.caption}</span> : null}
            <span className={styles.taskLine}>{task.command}</span>
            {"url" in task ? (
              <span className={styles.url}>
                {task.url}
                <AppGlyph name="copy" />
              </span>
            ) : null}
          </div>
        ))}
      </div>
      <span className={styles.ended}>Ended</span>
      <div className={styles.grid}>
        {ENDED.map((task) => (
          <div key={task.command} className={styles.task} data-outcome={task.mark}>
            <span className={styles.taskTop}>
              <StateMark state={task.mark} />
            </span>
            <span className={styles.outcome} data-outcome={task.mark}>
              {task.outcome}
            </span>
            <span className={styles.taskLine}>{task.command}</span>
            {task.lines.map((line) => (
              <span key={line} className={styles.taskLine}>
                {line}
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

/**
 * The window at one moment. What has not arrived keeps its place unseen, and the
 * stylesheet moves the rest over it, so the finished picture's layout holds at
 * every moment. Each `data-part` is a piece LiveWindow can animate.
 */
export function WindowPicture({
  moment = FINISHED,
  code,
}: {
  readonly moment?: Moment
  readonly code: ReactNode
}) {
  return (
    <div role="img" aria-label={APP_WINDOW_LABEL} className={`${ui.app} ${styles.window}`}>
      <div
        aria-hidden="true"
        className={styles.columns}
        {...(moment.replied ? {} : { "data-unreplied": "" })}
        {...(moment.tested ? {} : { "data-untested": "" })}
        {...(moment.asked ? {} : { "data-unasked": "" })}
      >
        <Sidebar moment={moment} />
        <Thread moment={moment} code={code} />
        <Background moment={moment} />
      </div>
    </div>
  )
}
