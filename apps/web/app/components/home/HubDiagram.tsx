import type { ReactNode } from "react"
import { Visual } from "./app-parts"
import v from "./visuals.module.css"

export const HUB_DIAGRAM_LABEL =
  "A diagram of a Mac, the hub and an iPhone, one above the other. Your agents run on the Mac. The Mac sends conversations to the hub, and Project sync snapshots where Project sync is set up. The hub stores and relays: it sends conversations and notifications to the iPhone. Answers and edits go the other way, from the iPhone to the hub and on to the Mac."

function Place({
  name,
  does,
  children,
}: {
  readonly name: string
  readonly does: string
  readonly children: ReactNode
}) {
  return (
    <div className={v.place}>
      <svg viewBox="0 0 32 32" aria-hidden="true">
        {children}
      </svg>
      <span className={v.placeName}>{name}</span>
      <span className={v.muted}>{does}</span>
    </div>
  )
}

/** What goes down on the left, and what comes back up on the right. */
function Between({ down, up }: { readonly down: readonly string[]; readonly up: string }) {
  return (
    <div className={v.between}>
      <div>
        <svg viewBox="0 0 12 48" aria-hidden="true">
          <path d="M6 2v43M2 41l4 4 4-4" />
        </svg>
        <span>
          {down.map((line) => (
            <span key={line}>{line}</span>
          ))}
        </span>
      </div>
      <div>
        <svg viewBox="0 0 12 48" aria-hidden="true">
          <path d="M6 46V3M2 7l4-4 4 4" />
        </svg>
        <span>
          <span>{up}</span>
        </span>
      </div>
    </div>
  )
}

/** The Mac, the hub and the iPhone, and what travels between them. One column at every width. */
export function HubDiagram() {
  return (
    <Visual label={HUB_DIAGRAM_LABEL}>
      <div className={v.hub}>
        <Place name="Your Mac" does="Agents run here">
          <rect x="5" y="6" width="22" height="15" rx="2.5" />
          <path d="M2 25h28" />
        </Place>
        <Between
          down={["Conversations", "Snapshots, if Project sync is set up"]}
          up="Answers and edits"
        />
        <Place name="The hub" does="Stores and relays">
          <rect x="5" y="5" width="22" height="10" rx="2.5" />
          <rect x="5" y="17" width="22" height="10" rx="2.5" />
          <path d="M10 10h.01M10 22h.01" />
        </Place>
        <Between down={["Conversations", "Notifications"]} up="Answers and edits" />
        <Place name="Your iPhone" does="Shows and answers">
          <rect x="9" y="3" width="14" height="26" rx="3.5" />
          <path d="M14 7h4" />
        </Place>
      </div>
    </Visual>
  )
}
