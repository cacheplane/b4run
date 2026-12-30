import "server-only"
import { join } from "node:path"
import { webContentRoot } from "../../../lib/content-root"
import { captureSize, type ShotSize } from "../framework/shots"

/* Screenshots of the iPhone app, public/media/app/iphone-<id>.png with a size in
   shots.json beside them. A page shows the ones that are published. */

const DIRECTORY = join(webContentRoot(), "../public/media/app")

export type PhoneShotId = "threads" | "thread" | "approval" | "pair" | "widget"

export const PHONE_SHOTS: Readonly<
  Record<PhoneShotId, { readonly alt: string; readonly caption: string }>
> = {
  threads: {
    alt: "The iPhone app's list of threads. One needs you, one is working and four have finished. The one that needs you asks to run a command, with buttons to allow it once or deny it.",
    caption: "Your threads",
  },
  thread: {
    alt: "A thread open in the iPhone app. Its one step is opened to show the command it ran and what came back, above the agent's answer.",
    caption: "One thread",
  },
  approval: {
    alt: "A thread in the iPhone app where the agent wants to run a command and waits for an answer, with buttons to allow it or deny it.",
    caption: "A request, waiting",
  },
  pair: {
    alt: "The iPhone app's screen for connecting to a Mac.",
    caption: "Connecting to a Mac",
  },
  widget: {
    alt: "The Threads widget on an iPhone, listing threads.",
    caption: "The Threads widget",
  },
}

export interface PhoneShot extends Pick<ShotSize, "width" | "height"> {
  readonly id: PhoneShotId
  readonly src: string
  readonly alt: string
  readonly caption: string
}

/** The screenshots of `ids` that have both a file and a size, in that order. */
export function phoneShots(
  ids: readonly PhoneShotId[],
  directory = DIRECTORY,
): readonly PhoneShot[] {
  return ids.flatMap((id) => {
    const file = `iphone-${id}.png`
    const size = captureSize(directory, file)
    if (!size) return []
    const { width, height } = size
    return [{ id, src: `/media/app/${file}`, ...PHONE_SHOTS[id], width, height }]
  })
}
