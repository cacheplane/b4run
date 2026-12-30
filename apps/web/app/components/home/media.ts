import "server-only"
import { join } from "node:path"
import { webContentRoot } from "../../../lib/content-root"
import { cutsExist } from "../framework/clips"
import { captureSize, type ShotSize } from "../framework/shots"
import type { CapabilityId } from "./copy"

const DIRECTORY = join(webContentRoot(), "../public/media/home")

export const clipPath = (id: CapabilityId | "hero") => `/media/home/app-${id}`
export const shotPath = (id: CapabilityId) => `/media/home/shot-${id}.png`

/** Both cuts of a film and their posters exist. Read when the site builds. */
export const clipReady = (id: CapabilityId | "hero", directory = DIRECTORY): boolean =>
  cutsExist(directory, `app-${id}`)

/** The size of a card's capture of the app, or null until it is published with one. */
export const shotFor = (id: CapabilityId, directory = DIRECTORY): ShotSize | null =>
  captureSize(directory, `shot-${id}.png`)
