import "server-only"
import { existsSync, readFileSync } from "node:fs"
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

export interface ShotSize {
  readonly width: number
  readonly height: number
  /** The width that shows the app at its own size. */
  readonly natural: number
}

/** A capture's size, from the shots.json beside it, or null while either is missing. */
export function captureSize(directory: string, file: string): ShotSize | null {
  const manifest = join(directory, "shots.json")
  if (!existsSync(manifest) || !existsSync(join(directory, file))) return null
  const { shots } = JSON.parse(readFileSync(manifest, "utf8")) as {
    readonly shots: Readonly<Record<string, Capture>>
  }
  const { width, height, scale = 2 } = shots[file] ?? {}
  if (!width || !height) return null
  return { width, height, natural: Math.round(width / scale) }
}

/**
 * A capture's pixels, and the width that shows the app at its own size. Read
 * from shots.json, which is written with the captures, while the page builds.
 */
export function shotSize(file: ShotFile): ShotSize {
  const size = captureSize(join(webContentRoot(), "../public/media/framework"), file)
  if (!size) throw new Error(`shots.json has no size for ${file}`)
  return size
}
