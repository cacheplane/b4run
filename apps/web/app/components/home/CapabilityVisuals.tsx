import Image from "next/image"
import { type PhoneShot, phoneShots } from "../phone/phone-shots"
import {
  APPROVAL,
  ApprovalCard,
  CountTiles,
  Pill,
  SheetHead,
  TrafficLights,
  Visual,
} from "./app-parts"
import ui from "./app-ui.module.css"
import { AppGlyph } from "./marks"
import v from "./visuals.module.css"

/* Fragments of the app for the capability cards. Each shows one screen that
   exists in b4app: ProjectHistoryView's list, the folder setup in
   ProjectSyncView, and a thread on the iPhone. The words are the app's; project
   ids and digests are left out. Pictures, not controls. Project sync and the
   sidebar have files of their own, since they move: SyncDemo and ApprovalDemo. */

const SNAPSHOTS = [
  {
    generation: 12,
    saved: "Dec 28, 2026 at 3:12:04 PM",
    size: "11 files · 48 KB",
  },
  {
    generation: 11,
    saved: "Dec 28, 2026 at 2:40:51 PM",
    size: "11 files · 47 KB",
  },
  {
    generation: 10,
    saved: "Dec 27, 2026 at 5:06:18 PM",
    size: "10 files · 45 KB",
  },
] as const

/** Snapshot history, before one is chosen: the restore form is the next screen. */
export function HistoryVisual() {
  return (
    <Visual label="Snapshot history for a project in Agent Workspace. Generations 12, 11 and 10 are listed with their save time and size, each with a Restore button.">
      <div className={v.sheet}>
        <SheetHead title="Snapshot history" />
        <div className={v.cards}>
          {SNAPSHOTS.map(({ generation, saved, size }) => (
            <div key={generation} className={v.card}>
              <span className={v.cardHead}>
                <span className={v.cardName}>Generation {generation}</span>
                <Pill tone="outline">Restore…</Pill>
              </span>
              <span className={v.muted}>
                <span className={v.unit}>Saved {saved}</span>
                <span className={v.size}> · {size}</span>
              </span>
            </div>
          ))}
        </div>
        <span className={v.sheetActions}>
          <span className={v.back}>Back</span>
          <Pill>Done</Pill>
        </span>
      </div>
    </Visual>
  )
}

/** The folder setup, where previews are asked for, with the app's own caveat whole. */
export function PreviewVisual() {
  return (
    <Visual label="Setting up Project sync for a folder in Agent Workspace. The box for automatic private LangSmith previews is ticked. The text under it says previews need separate Mac approval and a grant from the Hub operator, and that publishing stays manual.">
      <div className={v.sheet}>
        <SheetHead title="Project sync" />
        <span className={v.folder}>
          <span className={v.cardName}>Back up this project</span>
          <code>/Users/sam/repos/support-bot</code>
          <span className={`${v.muted} ${v.wide}`}>
            Local .env files, installed dependencies and the runtime workspace stay on this Mac.
            Only this Mac can write these snapshots.
          </span>
        </span>
        <div className={`${v.card} ${v.toggle}`}>
          <span className={v.checkbox}>
            <AppGlyph name="check" />
          </span>
          <span>
            <span className={v.cardName}>Also request automatic private LangSmith previews</span>
            <span className={v.muted}>
              Previews require separate Mac approval and a grant from the Hub operator. The server
              builds and deploys approved edits with test access. Previews may incur charges.
              Publishing stays manual.
            </span>
          </span>
        </div>
        <span className={v.sheetActions}>
          <span className={v.back}>Back</span>
          <Pill>Done</Pill>
          <Pill tone="ink">Start sync…</Pill>
        </span>
      </div>
    </Visual>
  )
}

function MacCorner() {
  return (
    <div className={v.mac}>
      <span className={v.macTop}>
        <TrafficLights />
      </span>
      <CountTiles needYou={1} />
      <div className={v.open}>
        <ApprovalCard />
      </div>
    </div>
  )
}

/** The Mac app with the real iPhone app in front of it, once its screenshot is published. */
export function DevicesVisual({ shot = phoneShots(["approval"])[0] }: { shot?: PhoneShot }) {
  if (shot)
    return (
      <Visual
        label={`The corner of the Mac app, where Run the migration waits for approval of npm run migrate, beside a screenshot of the iPhone app. ${shot.alt}`}
      >
        <div className={`${v.devices} ${v.real}`}>
          <MacCorner />
          <Image
            className={v.phoneShot}
            src={shot.src}
            alt=""
            width={shot.width}
            height={shot.height}
            sizes="200px"
          />
        </div>
      </Visual>
    )
  return (
    <Visual label="The corner of the Mac app beside an iPhone. Both show the same thread, Run the migration, waiting for approval of npm run migrate.">
      <div className={v.devices}>
        <MacCorner />
        <div className={v.phone}>
          <span className={v.phoneTop}>
            <span className={v.round}>
              <AppGlyph name="back" />
            </span>
            <span className={v.strong}>{APPROVAL.thread}</span>
          </span>
          <span className={v.phoneCard}>
            <span className={v.strong}>The agent wants to run a command</span>
            <code className={ui.command}>{APPROVAL.command}</code>
            <span className={v.phoneActions}>
              <Pill tone="ink">Allow once</Pill>
              <span className={v.deny}>Deny</span>
            </span>
          </span>
          <span className={v.phoneDock}>
            <span className={v.round}>
              <AppGlyph name="plus" />
            </span>
            <span className={v.phoneField}>
              Message Codex
              <span className={v.phoneStop}>
                <span />
              </span>
              <span className={v.phoneSend}>
                <AppGlyph name="up" />
              </span>
            </span>
          </span>
        </div>
      </div>
    </Visual>
  )
}
