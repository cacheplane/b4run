import type { ReactNode } from "react"
import { Chapter, ChapterCard, ChapterCards } from "./Chapter"
import { hub, hubSections } from "./copy"
import { HubArchitecture } from "./HubArchitecture"
import { HubCommands } from "./HubCommands"
import { HubDiagram } from "./HubDiagram"

const visuals: Record<(typeof hubSections)[number]["id"], ReactNode> = {
  what: <HubDiagram />,
  built: <HubArchitecture />,
  run: <HubCommands />,
  cloud: null,
}

/** What the hub is for, how to run one, and the one B4 hosts. */
export function HubChapter() {
  return (
    <Chapter id="hub" {...hub}>
      <ChapterCards>
        {hubSections.map(({ id, ...section }) => (
          <ChapterCard key={id} id={`hub-${id}`} {...section}>
            {visuals[id]}
          </ChapterCard>
        ))}
      </ChapterCards>
    </Chapter>
  )
}
