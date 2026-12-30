import { existsSync } from "node:fs"
import { join } from "node:path"
import { webContentRoot } from "../../../lib/content-root"

export type ClipName =
  | "hero"
  | "files"
  | "guarded"
  | "durable"
  | "protocols"
  | "visible"
  | "tested"
  | "shipped"

const FILES = ["wide.mp4", "tall.mp4", "wide.png", "tall.png"] as const

/** Both cuts of a film and their posters exist. Read when the site builds. */
export function cutsExist(directory: string, name: string): boolean {
  return FILES.every((file) => existsSync(join(directory, `${name}-${file}`)))
}

/** A film of the framework page is published. */
export function clipAvailable(
  name: ClipName,
  directory = join(webContentRoot(), "../public/media/framework"),
): boolean {
  return cutsExist(directory, name)
}
