import "server-only"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { webContentRoot } from "../../../lib/content-root"

/** Captures of Agent Workspace in public/media/framework. */
export type ShotFile = "shot-approval.png" | "shot-thread.png" | "shot-steps.png"

interface Capture {
  readonly width?: number
  readonly height?: number
  /** Image pixels to a point of the captured window. */
  readonly scale?: number
}

/**
 * A capture's pixels, and the width that shows the app at its own size. Read
 * from shots.json, which is written with the captures, while the page builds.
 */
export function shotSize(file: ShotFile): {
  readonly width: number
  readonly height: number
  readonly natural: number
} {
  const path = join(webContentRoot(), "../public/media/framework/shots.json")
  const { shots } = JSON.parse(readFileSync(path, "utf8")) as {
    readonly shots: Readonly<Record<string, Capture>>
  }
  const { width, height, scale = 2 } = shots[file] ?? {}
  if (!width || !height) throw new Error(`shots.json has no size for ${file}`)
  return { width, height, natural: Math.round(width / scale) }
}
