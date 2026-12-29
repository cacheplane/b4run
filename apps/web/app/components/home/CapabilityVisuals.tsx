import type { ReactNode } from "react"
import { ApprovalCard, CountTiles, Pill, ThreadRow, TrafficLights } from "./app-parts"
import ui from "./app-ui.module.css"
import { AppGlyph, StateMark } from "./marks"
import v from "./visuals.module.css"

/* Fragments of the app for the capability cards. The words come from the app:
   ProjectSyncView, ProjectHistoryView and the sidebar. Pictures, not controls. */

function Visual({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div role="img" aria-label={label} className={`${ui.app} ${v.visual}`}>
      <div aria-hidden="true" className={v.inner}>
        {children}
      </div>
    </div>
  )
}

function SheetHead({ title, action }: { readonly title: string; readonly action?: string }) {
  return (
    <span className={v.sheetHead}>
      <span className={v.sheetTitle}>{title}</span>
      {action ? <Pill tone="outline">{action}</Pill> : null}
    </span>
  )
}

function ProjectCard({
  name,
  status,
  message,
  className,
}: {
  readonly name: string
  readonly status: string
  readonly message?: string
  readonly className?: string | undefined
}) {
  return (
    <div className={className ? `${v.project} ${className}` : v.project}>
      <span className={v.projectHead}>
        <span className={v.projectName}>{name}</span>
        <Pill tone="outline">History…</Pill>
        <span className={v.wide}>
          <Pill tone="outline">Pause…</Pill>
        </span>
      </span>
      <span className={v.status}>{status}</span>
      {message ? <span className={v.muted}>{message}</span> : null}
    </div>
  )
}

export function SyncVisual() {
  return (
    <Visual label="The Project sync sheet in Agent Workspace. The support-bot project is saved at generation 12, backup only, with a Choose folder button.">
      <div className={v.sheet}>
        <SheetHead title="Project sync" action="Refresh" />
        <span className={v.muted}>
          Back up trusted B4 projects from this Mac to your Hub.
          <span className={v.wide}> Sync continues when you close this window.</span>
        </span>
        <div className={v.snapshots}>
          <ProjectCard
            name="support-bot"
            status={"Saved · Generation\u00a012\u00a0· Backup only"}
            message="The Hub has this snapshot."
          />
          <ProjectCard
            name="research-agent"
            status="Saved · Generation 4 · Backup only"
            className={v.second}
          />
        </div>
        <span className={v.sheetActions}>
          <span className={v.wide}>
            <Pill tone="outline">Browse backups</Pill>
          </span>
          <Pill>Done</Pill>
          <Pill tone="ink">Choose folder…</Pill>
        </span>
      </div>
    </Visual>
  )
}

const SNAPSHOTS = [
  {
    generation: 12,
    saved: "Saved today",
    time: "at 3:12 PM",
    size: "11 files · 48 KB",
  },
  {
    generation: 11,
    saved: "Saved today",
    time: "at 2:40 PM",
    size: "11 files · 47 KB",
  },
  {
    generation: 10,
    saved: "Saved yesterday",
    time: "at 5:06 PM",
    size: "10 files · 45 KB",
  },
] as const

export function HistoryVisual() {
  return (
    <Visual label="Snapshot history for a project. Generations 12, 11 and 10 are listed with their save time and size, each with a Restore button. Generation 11 is selected and a Restore copy button is ready.">
      <div className={v.sheet}>
        <SheetHead title="Snapshot history" />
        <div className={v.snapshots}>
          {SNAPSHOTS.map(({ generation, saved, time, size }) => (
            <div
              key={generation}
              className={v.snapshot}
              {...(generation === 11 ? { "data-selected": "" } : {})}
            >
              <span>
                <span className={v.strong}>Generation {generation}</span>
                <span className={v.muted}>
                  <span className={v.unit}>{saved}</span> <span className={v.unit}>{time}</span>
                  <span className={v.size}> · {size}</span>
                </span>
              </span>
              <Pill tone="outline">Restore…</Pill>
            </div>
          ))}
        </div>
        <span className={v.sheetActions}>
          <span className={v.muted}>
            <span className={v.roomy}>New folder: </span>b4-restore-11
          </span>
          <Pill tone="ink">Restore copy…</Pill>
        </span>
      </div>
    </Visual>
  )
}

const PREVIEWS = [
  { generation: 12, state: "ready", mark: "finished" },
  { generation: 11, state: "superseded", mark: "stopped" },
] as const

export function PreviewVisual() {
  return (
    <Visual label="Project sync with automatic private LangSmith previews turned on. The support-bot project is saved at generation 12 and its last preview is ready.">
      <div className={v.sheet}>
        <SheetHead title="Project sync" action="Refresh" />
        <div className={v.toggle}>
          <span className={v.checkbox}>
            <AppGlyph name="check" />
          </span>
          <span>
            <span className={v.strong}>Also request automatic private LangSmith previews</span>
            <span className={v.muted}>Publishing stays manual.</span>
          </span>
        </div>
        <ProjectCard
          name="support-bot"
          status={"Saved · Generation\u00a012\u00a0· Last preview · ready"}
        />
        <div className={v.steps}>
          {PREVIEWS.map(({ generation, state, mark }) => (
            <span key={generation}>
              <StateMark state={mark} />
              Generation {generation}
              <span className={v.muted}>
                <span className={v.wide}>Private preview · </span>
                {state}
              </span>
            </span>
          ))}
        </div>
      </div>
    </Visual>
  )
}

export function AttentionVisual() {
  return (
    <Visual label="The Agent Workspace sidebar beside an open thread. Two threads need you, two are working and one has finished. A card asks to run npm run migrate, with Allow once and Deny.">
      <div className={v.attention}>
        <div className={v.sidebar}>
          <CountTiles />
          <ApprovalCard />
          <div>
            <ThreadRow title="Release checklist" state="working" selected />
            <ThreadRow title="Pricing page research" state="working" />
            <ThreadRow title="Hub retention question" state="finished" />
          </div>
        </div>
        <div className={v.openThread}>
          <span className={v.threadHead}>
            <span className={v.sheetTitle}>Release checklist</span>
            <span className={v.muted}>Codex · ~/repos/support-bot</span>
          </span>
          <span className={v.bubble}>Get support-bot ready.</span>
          <span className={v.muted}>6 steps · 48s</span>
          <span>The greeting tool is in place. Next is the full test suite.</span>
          <span className={v.running}>
            <StateMark state="working" />
            <code>npm test</code>
          </span>
          <span className={v.threadField}>Message Codex</span>
        </div>
      </div>
    </Visual>
  )
}

export function DevicesVisual() {
  return (
    <Visual label="The corner of the Mac app beside an iPhone showing the same thread, Release checklist. The iPhone app is coming soon.">
      <div className={v.devices}>
        <div className={v.mac}>
          <span className={v.macTop}>
            <TrafficLights />
          </span>
          <div className={v.open}>
            <CountTiles />
          </div>
          <div>
            <ThreadRow title="Release checklist" state="working" selected />
            <ThreadRow title="Pricing page research" state="working" />
            <div className={v.open}>
              <ThreadRow title="Hub retention question" state="finished" />
              <ThreadRow title="Flaky test triage" />
              <ThreadRow title="Landing copy pass" />
            </div>
          </div>
        </div>
        <div className={v.phone}>
          <span className={v.phoneTop}>
            <span className={v.round}>
              <AppGlyph name="back" />
            </span>
            <span className={v.strong}>Release checklist</span>
          </span>
          <span className={`${v.muted} ${v.open}`}>6 steps · 48s</span>
          <span className={v.phoneCard}>
            <span className={v.muted}>The agent wants to run a command</span>
            <code className={ui.command}>npm run build</code>
            <Pill tone="ink">Allow once</Pill>
          </span>
          <span className={v.soon}>Coming soon</span>
          <span className={v.phoneField}>
            Message
            <span>
              <AppGlyph name="up" />
            </span>
          </span>
        </div>
      </div>
    </Visual>
  )
}
