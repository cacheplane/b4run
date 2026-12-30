import "server-only"
import { existsSync } from "node:fs"
import { join } from "node:path"
import { webContentRoot } from "../../../lib/content-root"
import { type PhoneShot, type PhoneShotId, phoneShots } from "./phone-shots"

/* Silent recordings of the iPhone app, public/media/app/iphone-clip-<id>.mp4 with a
   frame of each as its poster, .png. Where one is not published, its screenshot
   stands in; where there is neither, there is nothing. */

const DIRECTORY = join(webContentRoot(), "../public/media/app")

export const PHONE_CLIP_SIZE = { width: 600, height: 1304 } as const

export type PhoneClipId = "follow" | "answer" | "read" | "notified"

interface PhoneClip {
  /** What the recording shows, for people who do not see it. */
  readonly alt: string
  /** What the Pause button calls it. */
  readonly label: string
  readonly shot?: PhoneShotId
}

export const PHONE_CLIPS: Readonly<Record<PhoneClipId, PhoneClip>> = {
  follow: {
    alt: "The iPhone app's list of threads, with counts of the ones that need you, are working and have finished. A new thread starts working and another finishes, and the counts follow.",
    label: "thread list",
    shot: "threads",
  },
  answer: {
    alt: "In the iPhone app, a thread where Codex asks to run npm test. Allow once is tapped, the command runs on the Mac, and the agent answers that all 3 checkout tests pass.",
    label: "approval",
    shot: "approval",
  },
  read: {
    alt: "A finished thread opened in the iPhone app. Its one step is opened to show the command Claude Code ran and what came back, above the agent's answer.",
    label: "thread",
    shot: "thread",
  },
  notified: {
    alt: "An iPhone Home Screen. A notification from Agent Workspace arrives: Run the cart tests, waiting for your approval. It is tapped, and the thread opens on the request.",
    label: "notification",
  },
}

export type PhoneMedia =
  | { readonly kind: "film"; readonly id: PhoneClipId; readonly file: string }
  | { readonly kind: "shot"; readonly shot: PhoneShot }

/** The recording and its poster if both are published, else the screenshot, else null. */
export function phoneMedia(id: PhoneClipId, directory = DIRECTORY): PhoneMedia | null {
  const file = `iphone-clip-${id}`
  if ([".mp4", ".png"].every((type) => existsSync(join(directory, file + type))))
    return { kind: "film", id, file: `/media/app/${file}` }
  const { shot: fallback } = PHONE_CLIPS[id]
  const [shot] = fallback ? phoneShots([fallback], directory) : []
  return shot ? { kind: "shot", shot } : null
}
