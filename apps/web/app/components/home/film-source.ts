import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { webContentRoot } from "../../../lib/content-root"

export interface Cue {
  readonly start: number
  readonly end: number
  readonly text: string
}

/** What the page reads of the film's manifest (marketing/film/film.json). */
export interface FilmData {
  readonly chapters: readonly { readonly label: string; readonly shot: string }[]
  readonly shots: readonly { readonly label: string; readonly time: number }[]
  readonly duration: number
}

/** A part of the film a visitor can go to. */
export interface Chapter {
  readonly label: string
  readonly start: number
  readonly end: number
}

/**
 * The film's own list of chapters. Each opens with a shot, whose time the
 * narration sets, so a film timed again moves its chapters too.
 */
export function chaptersOf({
  chapters,
  shots,
  duration,
}: FilmData): readonly Chapter[] {
  const starts = chapters.map(({ label, shot }) => {
    const opening = shots.find((s) => s.label === shot)
    if (!opening) throw new Error(`The film has no shot "${shot}" for the chapter "${label}"`)
    return opening.time
  })
  return chapters.map(({ label }, index) => ({
    label,
    start: starts[index] ?? 0,
    end: starts[index + 1] ?? duration,
  }))
}

function seconds(time: string): number {
  const [h, m, s] = time.split(":").map(Number)
  if (h === undefined || m === undefined || s === undefined || Number.isNaN(h + m + s))
    throw new Error(`Expected HH:MM:SS.mmm, not ${time}`)
  return h * 3600 + m * 60 + s
}

/** Plain WebVTT, as the recording studio writes it: no cue names or settings. */
export function parseCues(vtt: string): readonly Cue[] {
  const [header, ...blocks] = vtt.trim().replaceAll("\r", "").split(/\n\n+/)
  if (header !== "WEBVTT" || blocks.length === 0) throw new Error("Expected WebVTT narration")
  return blocks.map((block) => {
    const [times = "", ...lines] = block.split("\n")
    const [start = "", end = ""] = times.split(" --> ")
    return { start: seconds(start), end: seconds(end), text: lines.join(" ") }
  })
}

/**
 * What the page needs of the film's files. The home page is static, so this is
 * read when the site builds and the cues arrive in its HTML.
 */
export function filmSource(file = join(webContentRoot(), "../public/media/home/save-to-running")) {
  return {
    // A copy of the manifest sits beside the film, so the site builds from
    // its own folder; rendering the film writes it.
    chapters: chaptersOf(JSON.parse(readFileSync(`${file}.json`, "utf8")) as FilmData),
    cues: parseCues(readFileSync(`${file}.en.vtt`, "utf8")),
    /** The narrated cuts exist, so sound can be offered. */
    narrated: ["wide", "tall"].every((cut) => existsSync(`${file}-${cut}-voice.mp4`)),
  }
}
