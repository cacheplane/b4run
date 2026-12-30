import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { APP_STORE_URL } from "../site-links"
import { AppStore } from "./AppStore"
import { PhoneShots } from "./PhoneShots"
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
