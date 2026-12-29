import type { ReactNode } from "react"
import { ApprovalCard, CountTiles, Pill, ThreadRow, TrafficLights } from "./app-parts"
import ui from "./app-ui.module.css"
import { AppGlyph } from "./marks"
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

export function SyncVisual() {
  return (
    <Visual label="The Project sync sheet in Agent Workspace. The support-bot project is saved at generation 12, backup only, with a Choose folder button.">
      <div className={v.sheet}>
        <span className={v.sheetTitle}>Project sync</span>
        <span className={v.muted}>
          Back up trusted B4 projects from this Mac to your Hub. Sync continues when you close this
          window.
        </span>
        <div className={v.project}>
          <span className={v.projectHead}>
            <span className={v.strong}>support-bot</span>
            <Pill tone="outline">History…</Pill>
            <Pill tone="outline">Pause…</Pill>
          </span>
          <span className={v.status}>Saved · Generation 12 · Backup only</span>
          <span className={v.muted}>The Hub has this snapshot.</span>
        </div>
        <span className={v.sheetActions}>
          <Pill>Done</Pill>
          <Pill tone="ink">Choose folder…</Pill>
        </span>
      </div>
    </Visual>
  )
}

const SNAPSHOTS = [
  { generation: 12, saved: "Saved today at 3:12 PM", size: "11 files · 48 KB" },
  { generation: 11, saved: "Saved today at 2:40 PM", size: "11 files · 47 KB" },
  {
    generation: 10,
    saved: "Saved yesterday at 5:06 PM",
    size: "10 files · 45 KB",
  },
] as const

export function HistoryVisual() {
  return (
    <Visual label="Snapshot history for a project. Generations 12, 11 and 10 are listed with their save time and size, each with a Restore button. Generation 11 is selected and a Restore copy button is ready.">
      <div className={v.sheet}>
        <span className={v.sheetTitle}>Snapshot history</span>
        <div className={v.snapshots}>
          {SNAPSHOTS.map(({ generation, saved, size }) => (
            <div
              key={generation}
              className={v.snapshot}
              {...(generation === 11 ? { "data-selected": "" } : {})}
            >
              <span>
                <span className={v.strong}>Generation {generation}</span>
                <span className={v.muted}>
                  {saved} · {size}
                </span>
              </span>
              <Pill tone="outline">Restore…</Pill>
            </div>
          ))}
        </div>
        <span className={v.sheetActions}>
          <span className={v.muted}>New folder: b4-restore-11</span>
          <Pill tone="ink">Restore copy…</Pill>
        </span>
      </div>
    </Visual>
  )
}

export function PreviewVisual() {
  return (
    <Visual label="Project sync with automatic private LangSmith previews turned on. The support-bot project is saved at generation 12 and its last preview is ready.">
      <div className={v.sheet}>
        <div className={v.toggle}>
          <span className={v.checkbox}>
            <AppGlyph name="check" />
          </span>
          <span>
            <span className={v.strong}>Also request automatic private LangSmith previews</span>
            <span className={v.muted}>Publishing stays manual.</span>
          </span>
        </div>
        <div className={v.project}>
          <span className={v.projectHead}>
            <span className={v.strong}>support-bot</span>
            <Pill tone="outline">History…</Pill>
          </span>
          <span className={v.status}>Saved · Generation 12 · Last preview · ready</span>
        </div>
        <div className={v.steps}>
          <span>
            Generation 12
            <span className={v.muted}>Private preview · ready</span>
          </span>
          <span>
            Generation 11
            <span className={v.muted}>Private preview · superseded</span>
          </span>
        </div>
      </div>
    </Visual>
  )
}

export function AttentionVisual() {
  return (
    <Visual label="The Agent Workspace sidebar. Two threads need you, two are working and one has finished. A card asks to run npm run migrate, with Allow once and Deny.">
      <div className={v.sidebar}>
        <CountTiles />
        <ApprovalCard />
        <div>
          <ThreadRow title="Release checklist" state="working" />
        </div>
      </div>
    </Visual>
  )
}

export function DevicesVisual() {
  return (
    <Visual label="The corner of the Mac app beside an iPhone showing the same thread, Release checklist. The iPhone app is coming soon.">
      <div className={v.mac}>
        <span className={v.macTop}>
          <TrafficLights />
        </span>
        <CountTiles />
        <div>
          <ThreadRow title="Release checklist" state="working" selected />
          <ThreadRow title="Pricing page research" state="working" />
          <ThreadRow title="Hub retention question" state="finished" />
          <ThreadRow title="Landing copy pass" />
          <ThreadRow title="Scratch: regex help" />
        </div>
      </div>
      <div className={v.phone}>
        <span className={v.phoneTop}>
          <span className={v.round}>
            <AppGlyph name="back" />
          </span>
          <span className={v.strong}>Release checklist</span>
        </span>
        <span className={v.muted}>Codex</span>
        <span className={v.phoneCard}>
          <span className={v.muted}>The agent wants to run a command</span>
          <code className={ui.command}>npm run build</code>
          <Pill tone="ink">Allow once</Pill>
        </span>
        <span className={v.phoneField}>
          Message
          <span>
            <AppGlyph name="up" />
          </span>
        </span>
        <span className={v.soon}>Coming soon</span>
      </div>
    </Visual>
  )
}
