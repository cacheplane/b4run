import sources from "../homepage/tour/tour-sources.json"
import { ApprovalCard, CountTiles, QuestionCard, ThreadRow, TrafficLights } from "./app-parts"
import ui from "./app-ui.module.css"
import styles from "./app-window.module.css"
import { AppGlyph, StateMark } from "./marks"

export const APP_WINDOW_LABEL =
  "Agent Workspace on a Mac. The sidebar counts two threads that need you, two working and one finished. A card asks to run npm run migrate in the support-bot project, with Allow once and Deny. The open thread, Release checklist, runs on Codex: it has added a greeting tool and is on the third step of a four step plan. Project sync shows support-bot saved at generation 12. A Background panel lists a dev server at localhost:5173 and other running and ended tasks."

/** The app's own code colours, applied to a tested source file. */
const TOKEN =
  /(\/\*\*[\s\S]*?\*\/)|(`[^`]*`|"[^"]*")|\b(export|default|async|readonly|return)\b|\b(string)\b/g

function AppCode({ code }: { readonly code: string }) {
  const parts: React.ReactNode[] = []
  let end = 0
  for (const match of code.matchAll(TOKEN)) {
    if (match.index > end) parts.push(code.slice(end, match.index))
    const kind = match[1] ? "comment" : match[2] ? "string" : match[3] ? "keyword" : "type"
    parts.push(
      <span key={match.index} data-token={kind}>
        {match[0]}
      </span>,
    )
    end = match.index + match[0].length
  }
  parts.push(code.slice(end))
  return <>{parts}</>
}

function Sidebar() {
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
            <span className={styles.shortcut}>⌘N</span>
          </span>
          <span className={styles.viewOptions}>
            <AppGlyph name="lines" />
          </span>
        </div>
        <CountTiles />
        <ApprovalCard />
        <div className={styles.wideOnly}>
          <QuestionCard />
        </div>
        <div className={`${styles.rows} ${styles.wideOnly}`}>
          <ThreadRow title="Hub retention question" state="finished" />
        </div>
        <div className={styles.rows}>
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
  { step: "Read the release checklist", state: "done" },
  { step: "Add the greeting tool", state: "done" },
  { step: "Run the full test suite", state: "running" },
  { step: "Draft the release notes", state: "todo" },
] as const

function Thread() {
  return (
    <div className={styles.thread}>
      <div className={`${styles.topRow} ${styles.searchRow}`}>
        <span className={styles.search}>
          <AppGlyph name="search" />
          <span>Search threads, environments, and commands</span>
          <span className={styles.keycaps}>
            <span>⌘</span>
            <span>K</span>
          </span>
        </span>
      </div>
      <div className={styles.threadHeader}>
        <div className={styles.threadTitle}>
          <span>Release checklist</span>
          <span className={styles.more}>···</span>
        </div>
        <span className={styles.runtime}>Codex · codex · ~/repos/support-bot</span>
        <span className={styles.sync}>
          <AppGlyph name="folder" />
          Saved · Generation 12
        </span>
      </div>
      <div className={styles.transcript}>
        <span className={styles.bubble}>Add a greeting tool, then get support-bot ready.</span>
        <span className={styles.activity}>
          <span>6 steps · 48s</span>
          <span>Show</span>
        </span>
        <span className={styles.reply}>
          The tool is in place. B4 reads its types, so the model gets a schema for it.
        </span>
        <div className={`${styles.code} ${styles.wideOnly}`}>
          <span className={styles.codeHead}>
            <span>typescript</span>
            <span>Copy</span>
          </span>
          <pre>
            <AppCode code={sources.greet.trimEnd()} />
          </pre>
        </div>
        <div className={styles.plan}>
          <span className={styles.planTitle}>Plan · 2 of 4</span>
          {PLAN.map(({ step, state }) => (
            <span key={step} className={styles.step} data-state={state}>
              {state === "done" ? (
                <AppGlyph name="check" />
              ) : state === "running" ? (
                <StateMark state="working" turning />
              ) : (
                <span className={styles.todo} />
              )}
              {step}
            </span>
          ))}
        </div>
        <span className={styles.running}>
          <StateMark state="working" />
          <code>npm test</code>
          <span>0:41</span>
          <span>Show</span>
        </span>
      </div>
      <div className={styles.composer}>
        <span className={styles.field}>
          <span>Message Codex</span>
          <span className={styles.stop}>
            <span />
          </span>
        </span>
        <span className={styles.options}>
          <span>
            <AppGlyph name="terminal" />
            Codex
          </span>
          <span>
            Default model
            <AppGlyph name="chevron" />
          </span>
          <span>
            <AppGlyph name="shield" />
            Permissions
            <AppGlyph name="chevron" />
          </span>
        </span>
      </div>
    </div>
  )
}

const RUNNING = [
  { time: "2:06", command: "npm run…ort 5173", url: "localhost:5173" },
  { time: "0:41", command: "npm test" },
  { time: "1:02:06", caption: "Monitor", command: "gh run…it-status" },
  { time: "12:48", command: "tail -f…stem.log" },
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

function Background() {
  return (
    <div className={styles.panel}>
      <div className={styles.topRow}>
        <span className={styles.panelTitle}>
          Background<span> · 4 running</span>
        </span>
        <span className={styles.stopAll}>Stop all</span>
        <span className={styles.panelToggle}>
          <AppGlyph name="panel" />
        </span>
      </div>
      <div className={styles.grid}>
        {RUNNING.map((task) => (
          <div key={task.time} className={styles.task}>
            <span className={styles.taskTop}>
              <StateMark state="working" />
              <span className={styles.taskStop}>
                <span />
              </span>
            </span>
            <span className={styles.clock}>{task.time}</span>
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
 * The Mac app, drawn from its own source: 240 / fluid / 300 columns, a 52px top
 * row, and its sizes and words (b4app docs/screenshots/mac-window-light.png).
 * One image to assistive technology; nothing inside is a control. The Project
 * sync line shows the words of the app's Project sync sheet beside the thread.
 */
export function AppWindow() {
  return (
    <div role="img" aria-label={APP_WINDOW_LABEL} className={`${ui.app} ${styles.window}`}>
      <div aria-hidden="true" className={styles.columns}>
        <Sidebar />
        <Thread />
        <Background />
      </div>
    </div>
  )
}
