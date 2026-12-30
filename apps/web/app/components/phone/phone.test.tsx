import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { APP_STORE_URL } from "../site-links"
import { AppStore } from "./AppStore"
import { PhoneScreen } from "./PhoneScreen"
import { PhoneShots } from "./PhoneShots"
import { PHONE_CLIPS, type PhoneClipId, phoneMedia } from "./phone-clips"
import { PHONE_SHOTS, type PhoneShotId, phoneShots } from "./phone-shots"

const IDS = Object.keys(PHONE_SHOTS) as PhoneShotId[]
let directory: string
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "phone-shots-"))
})
afterEach(() => rmSync(directory, { recursive: true, force: true }))

const publish = (...ids: PhoneShotId[]) => {
  for (const id of ids) writeFileSync(join(directory, `iphone-${id}.png`), "")
  const shots = Object.fromEntries(
    ids.map((id) => [`iphone-${id}.png`, { width: 1206, height: 2622, scale: 3 }]),
  )
  writeFileSync(join(directory, "shots.json"), JSON.stringify({ shots }))
}
const html = () => renderToStaticMarkup(<PhoneShots ids={IDS} shots={phoneShots(IDS, directory)} />)

describe("the iPhone screenshots", () => {
  it("show nothing while none are published", () => {
    expect(html()).toBe("")
    writeFileSync(join(directory, "iphone-threads.png"), "")
    expect(html()).toBe("")
  })

  it("show one on its own, with its size and its words", () => {
    publish("thread")
    const out = html()
    expect(out).toContain('width="1206" height="2622"')
    expect(out).toContain("iphone-thread.png")
    expect(out).toContain(PHONE_SHOTS.thread.caption)
    expect(out).not.toContain("tabindex")
  })

  it("show the published ones in the order asked for, in a named row that scrolls", () => {
    publish("approval", "threads")
    expect(phoneShots(IDS, directory).map(({ id }) => id)).toEqual(["threads", "approval"])
    expect(html()).toMatch(/<section[^>]*aria-label="iPhone app screenshots"[^>]*tabindex="0"/i)
  })
})

describe("a phone screen", () => {
  const record = (id: PhoneClipId, type: string) =>
    writeFileSync(join(directory, `iphone-clip-${id}.${type}`), "")

  it("is the recording once both its files are published, and its screenshot until then", () => {
    expect(phoneMedia("follow", directory)).toBeNull()
    publish("threads")
    expect(phoneMedia("follow", directory)).toMatchObject({ kind: "shot", shot: { id: "threads" } })
    record("follow", "mp4")
    expect(phoneMedia("follow", directory)?.kind).toBe("shot")
    record("follow", "png")
    expect(phoneMedia("follow", directory)).toEqual({
      kind: "film",
      id: "follow",
      file: "/media/app/iphone-clip-follow",
    })
    expect(phoneMedia("notified", directory)).toBeNull()
  })

  it("holds the recording's size, describes it and waits to load it", () => {
    record("answer", "mp4")
    record("answer", "png")
    const media = phoneMedia("answer", directory)
    if (!media) throw new Error("no media")
    const out = renderToStaticMarkup(<PhoneScreen media={media} surface="home" />)
    expect(out).toMatch(
      /<img[^>]*src="\/media\/app\/iphone-clip-answer\.png" width="600" height="1304"/,
    )
    expect(out).toMatch(/<video[^>]*width="600" height="1304"/)
    expect(out).not.toMatch(/<video[^>]* src=|<source/)
    expect(out).toContain(PHONE_CLIPS.answer.alt.replaceAll("'", "&#x27;"))
    expect(out).toContain('aria-label="Pause the approval film"')
  })

  it("puts the phone around the screen alone: no button inside, nothing over it", () => {
    record("answer", "mp4")
    record("answer", "png")
    publish("thread")
    for (const id of ["answer", "read"] as const) {
      const media = phoneMedia(id, directory)
      if (!media) throw new Error("no media")
      const out = renderToStaticMarkup(<PhoneScreen media={media} surface="home" />)
      expect(out.match(/data-phone-frame/g)).toHaveLength(1)
      expect(out.match(/data-button="[\w-]+" aria-hidden="true"/g)).toHaveLength(4)
      // The frame's four closing tags come before the film's button.
      if (id === "answer") expect(out.indexOf("</video>")).toBeLessThan(out.indexOf("<button"))
      expect(out).not.toMatch(/data-phone-frame.*<button.*<video/)
    }
    expect(html().match(/data-phone-frame/g)).toHaveLength(1)
  })

  it("holds the screenshot's size too", () => {
    publish("thread")
    const media = phoneMedia("read", directory)
    if (!media) throw new Error("no media")
    const out = renderToStaticMarkup(<PhoneScreen media={media} surface="home" />)
    expect(out).toContain('width="1206" height="2622"')
    expect(out).not.toContain("<video")
  })
})

describe("the App Store", () => {
  it("is named in plain words until it has an address", () => {
    expect(renderToStaticMarkup(<AppStore url={null} />)).toBe("App Store")
    if (APP_STORE_URL === null) expect(renderToStaticMarkup(<AppStore />)).toBe("App Store")
  })

  it("links once it has one", () => {
    const out = renderToStaticMarkup(<AppStore url="https://apps.example/listing" />)
    expect(out).toContain('href="https://apps.example/listing"')
    expect(out).toContain('data-cta-id="iphone_app_store"')
  })
})
