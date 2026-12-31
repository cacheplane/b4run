// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { type MediaStub, stubMatchMedia } from "../../../homepage/motion/media-stub"
import { ReloadMidApproval } from "./ReloadMidApproval"

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | undefined
let media: MediaStub
let container: HTMLElement
beforeEach(() => {
  media = stubMatchMedia({})
})
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  media.restore()
})

async function mount() {
  container = document.createElement("div")
  document.body.replaceChildren(container)
  root = createRoot(container)
  await act(async () => root?.render(<ReloadMidApproval />))
}

const press = (name: string) =>
  act(async () => {
    const button = [...container.querySelectorAll("button")].find((b) => b.textContent === name)
    if (!button) throw new Error(`no ${name} button`)
    button.click()
  })
/** The one moment a reader can see. */
const shown = () => {
  const moments = [...container.querySelectorAll("[data-moment]:not([aria-hidden])")]
  expect(moments).toHaveLength(1)
  return moments[0] as Element
}
const moment = () => shown().getAttribute("data-moment")
const rows = () => [...shown().querySelectorAll("[data-row]")].map((row) => row.textContent)
const card = () => shown().querySelector("[data-approval]")
const chat = () => shown().querySelector('[aria-label="What the chat shows"]')?.textContent

const PARKED = ["Looked up KPAO and KSBA", "File N734ST from KPAO to KSBAwaiting"]

describe("ReloadMidApproval", () => {
  it("renders the restored chat, card included, without JavaScript", () => {
    container = document.createElement("div")
    container.innerHTML = renderToStaticMarkup(<ReloadMidApproval />)
    expect(moment()).toBe("restored")
    expect(rows()).toEqual(PARKED)
    expect(card()?.textContent).toContain("The agent wants to file N734ST from KPAO to KSBA")
    expect(card()?.textContent).toContain("Answers: Allow once or Deny")
    expect(shown().textContent).toContain("5 of 16 events shown")
  })

  it("goes back to an empty page, and before it to the same chat", async () => {
    await mount()
    const restored = chat()
    await press("Back")
    expect(moment()).toBe("reloaded")
    expect(rows()).toEqual([])
    expect(chat()).toContain("Empty.")
    await press("Back")
    expect(moment()).toBe("asking")
    expect(chat()).toBe(restored)
  })

  it("goes on to the allowed call, with no card left", async () => {
    await mount()
    await press("Next")
    expect(moment()).toBe("allowed")
    expect(rows()).toEqual(["Looked up KPAO and KSBA", "Recorded N734ST from KPAO to KSBA"])
    expect(card()).toBeNull()
    expect(chat()).toContain("The flight plan is recorded.")
  })

  it("starts over at the first lookup", async () => {
    await mount()
    await press("Start over")
    expect(moment()).toBe("looking")
    expect(rows()).toEqual(["Looking up KPAOrunning"])
  })

  it("has one live region, which names the moment", async () => {
    await mount()
    const live = container.querySelectorAll('[role="status"]')
    expect(live).toHaveLength(1)
    expect(live[0]?.textContent).toBe("Step 5 of 6: the server replays the thread")
    await press("Back")
    expect(live[0]?.textContent).toBe("Step 4 of 6: the page reloads")
  })

  it("offers no button but the stepper's own", async () => {
    await mount()
    expect([...container.querySelectorAll("button")].map((b) => b.textContent)).toEqual([
      "Start over",
      "Back",
      "Next",
      "Play",
    ])
  })
})
