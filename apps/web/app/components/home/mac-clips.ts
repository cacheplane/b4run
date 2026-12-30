import "server-only"
import { existsSync } from "node:fs"
import { join } from "node:path"
import { webContentRoot } from "../../../lib/content-root"
import { capabilities as appCapabilities } from "../app-landing/copy"
import { captureSize, type ShotSize } from "../framework/shots"

/* Silent recordings of the Mac app, public/media/app/mac-clip-<id>.mp4 with a frame of
   each as its poster, .png. Where one is not published, the page of the app's own
   screenshot stands in, shot-<id>.png. */

const DIRECTORY = join(webContentRoot(), "../public/media/app")

export const MAC_CLIP_SIZE = { width: 1600, height: 1000 } as const

export type MacClipId = "together" | "attended" | "readable"

interface MacClip {
  /** What the recording shows, for people who do not see it. */
  readonly alt: string
  /** What the Pause button calls it. */
  readonly label: string
}

export const MAC_CLIPS: Readonly<Record<MacClipId, MacClip>> = {
  together: {
    alt: "The Agent Workspace window on a Mac, with threads from Codex, Claude Code and a B4 agent in one sidebar. A new thread starts and asks to run a command, another finishes, and the counts of threads that need you, are working and have finished follow. A B4 thread is opened, then search lists the agents by name.",
    label: "Mac window",
  },
  attended: {
    alt: "The Agent Workspace window on a Mac. A Codex thread asks to run npm test. Allow once is chosen, the command runs, and the agent answers that all 3 checkout tests pass.",
    label: "Mac approval",
  },
  readable: {
    alt: "A finished Claude Code thread in Agent Workspace on a Mac. Its one step is opened to show the command the agent ran and what came back.",
    label: "Mac thread",
  },
}

export type MacMedia =
  | { readonly kind: "film"; readonly id: MacClipId; readonly file: string }
  | {
      readonly kind: "shot"
      readonly src: string
      readonly alt: string
      readonly size: ShotSize
    }

/** The recording and its poster if both are published, else the screenshot, else null. */
export function macMedia(id: MacClipId, directory = DIRECTORY): MacMedia | null {
  const file = `mac-clip-${id}`
  if ([".mp4", ".png"].every((type) => existsSync(join(directory, file + type))))
    return { kind: "film", id, file: `/media/app/${file}` }
  const shot = appCapabilities.find((capability) => capability.id === id)?.shot
  const size = captureSize(directory, `shot-${id}.png`)
  return shot && size
    ? { kind: "shot", src: `/media/app/shot-${id}.png`, alt: shot.alt, size }
    : null
}
