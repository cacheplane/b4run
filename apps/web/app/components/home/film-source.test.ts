import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
import film from "../../../../../marketing/film/film.json"
import { webContentRoot } from "../../../lib/content-root"
import { chaptersOf, filmSource, parseCues } from "./film-source"

const web = join(webContentRoot(), "..")
const published = join(web, "public/media/home/save-to-running.en.vtt")
const source = join(web, "../../marketing/film")

it("publishes the narration the studio records against", () => {
  // `node render.mjs` in marketing/film, and `publish` in the studio, copy it.
  expect(readFileSync(published, "utf8")).toBe(readFileSync(join(source, "narration.vtt"), "utf8"))
})

it("publishes the film's manifest beside the film", () => {
  // `node render.mjs` in marketing/film copies it; the site reads only the copy.
  expect(readFileSync(join(web, "public/media/home/save-to-running.json"), "utf8")).toBe(
    readFileSync(join(source, "film.json"), "utf8"),
  )
})

it("gives every line its time at the film's pace, in order, inside the film", () => {
  const { duration, wpm } = JSON.parse(readFileSync(join(source, "film.json"), "utf8"))
  let previous = 0
  for (const { start, end, text } of filmSource().cues) {
    expect(start, text).toBeGreaterThanOrEqual(previous)
    // `node marketing/studio/retime.mjs` writes these times.
    expect((text.split(" ").length * 60) / (end - start), text).toBeLessThanOrEqual(wpm + 0.01)
    // Two lines of a subtitle on a phone.
    expect(text.length, text).toBeLessThanOrEqual(64)
    expect(text).not.toContain("\u2014")
    previous = end
  }
  expect(previous).toBeLessThan(duration)
})

it("takes its chapters from the film's shots, end to end", () => {
  const { chapters } = filmSource()
  expect(chapters.map(({ label }) => label)).toEqual([
    "Folder",
    "New tool",
    "Approval",
    "Sync",
    "Deploy",
    "In the app",
  ])
  const times = film.shots.map(({ time }) => time)
  for (const [index, { start, end }] of chapters.entries()) {
    expect(times).toContain(start)
    expect(end).toBe(chapters[index + 1]?.start ?? film.duration)
    expect(end).toBeGreaterThan(start)
  }
  expect(chapters[0]?.start).toBe(0)
  // Timed again, they move with their shots; a shot renamed or dropped stops the build.
  const slower = film.shots.map((shot) => ({ ...shot, time: shot.time * 2 }))
  expect(chaptersOf({ ...film, shots: slower, duration: 200 })[3]?.start).toBe(
    (chapters[3]?.start ?? 0) * 2,
  )
  expect(() => chaptersOf({ ...film, shots: film.shots.slice(1) })).toThrow('no shot "Finder"')
})

it("offers sound only once both narrated cuts exist", () => {
  const directory = mkdtempSync(join(tmpdir(), "b4-film-"))
  const film = join(directory, "film")
  try {
    copyFileSync(published, `${film}.en.vtt`)
    copyFileSync(join(source, "film.json"), `${film}.json`)
    expect(filmSource(film).narrated).toBe(false)
    writeFileSync(`${film}-wide-voice.mp4`, "")
    expect(filmSource(film).narrated).toBe(false)
    writeFileSync(`${film}-tall-voice.mp4`, "")
    expect(filmSource(film).narrated).toBe(true)
  } finally {
    rmSync(directory, { recursive: true })
  }
})

it("rejects a file that is not plain WebVTT", () => {
  expect(() => parseCues("1\n00:00:00,000 --> 00:00:01,000\nNo")).toThrow("WebVTT")
  expect(() => parseCues("WEBVTT\n\n00:01 --> 00:02\nNo")).toThrow("HH:MM:SS")
})
