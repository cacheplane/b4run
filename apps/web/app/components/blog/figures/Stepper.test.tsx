// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { REDUCE } from "../../homepage/motion/media"
import { type MediaStub, stubMatchMedia } from "../../homepage/motion/media-stub"
import { StepperControls, useStepper } from "./Stepper"

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const LABELS = ["called", "running", "output", "settled"]

let stepper: ReturnType<typeof useStepper>
function Steps({ initial, length = 4 }: { readonly initial?: number; readonly length?: number }) {
  stepper = useStepper(length, initial)
  return <StepperControls stepper={stepper} label={LABELS[stepper.index] ?? ""} />
}

let root: Root | undefined
let media: MediaStub
let container: HTMLElement
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
  media = stubMatchMedia({ [REDUCE]: false })
  // Browsers drop focus from a button the moment it is disabled; jsdom does not.
  const setAttribute = HTMLButtonElement.prototype.setAttribute
  vi.spyOn(HTMLButtonElement.prototype, "setAttribute").mockImplementation(function (
    this: HTMLButtonElement,
    name,
    value,
  ) {
    setAttribute.call(this, name, value)
    if (name === "disabled" && document.activeElement === this) this.blur()
  })
})
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  media.restore()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

async function mount(element: React.ReactNode) {
  container = document.createElement("div")
  document.body.replaceChildren(container)
  root = createRoot(container)
  await act(async () => root?.render(element))
}
const button = (name: string) => {
  const match = [...container.querySelectorAll("button")].find((b) => b.textContent === name)
  if (!match) throw new Error(`no ${name} button`)
  return match
}
const press = (name: string) =>
  act(async () => {
    button(name).focus()
    button(name).click()
  })
const announced = () => container.querySelector('[role="status"]')?.textContent
const shown = () => container.querySelector('[aria-hidden="true"]')?.textContent
const tick = () => act(async () => void vi.runOnlyPendingTimers())

describe("useStepper", () => {
  it("stops at the end and at the start", async () => {
    await mount(<Steps initial={2} />)
    await act(async () => stepper.next())
    await act(async () => stepper.next())
    expect([stepper.index, stepper.atEnd]).toEqual([3, true])
    for (let i = 0; i < 5; i++) await act(async () => stepper.back())
    expect([stepper.index, stepper.atStart]).toEqual([0, true])
  })

  it("opens on the last step unless told otherwise, and resets to where it opened", async () => {
    await mount(<Steps />)
    expect(stepper.index).toBe(3)
    await mount(<Steps initial={1} />)
    await act(async () => stepper.next())
    await act(async () => stepper.reset())
    expect(stepper.index).toBe(1)
  })

  it("stays on a real step when the sequence gets shorter", async () => {
    await mount(<Steps />)
    await act(async () => root?.render(<Steps length={2} />))
    expect([stepper.index, stepper.atEnd]).toEqual([1, true])
  })

  it("plays from the start to the end, then stops", async () => {
    await mount(<Steps />)
    await act(async () => stepper.play())
    const seen = [stepper.index]
    while (stepper.playing) {
      await tick()
      seen.push(stepper.index)
    }
    expect(seen).toEqual([0, 1, 2, 3])
  })

  it("stop() and a manual step both end play", async () => {
    await mount(<Steps />)
    await act(async () => stepper.play())
    await act(async () => stepper.stop())
    await tick()
    expect([stepper.index, stepper.playing]).toEqual([0, false])
    await act(async () => stepper.play())
    await act(async () => stepper.next())
    await tick()
    expect([stepper.index, stepper.playing]).toEqual([1, false])
  })

  it("jumps to the end under reduced motion", async () => {
    media.restore()
    media = stubMatchMedia({ [REDUCE]: true })
    await mount(<Steps initial={0} />)
    await act(async () => stepper.play())
    expect([stepper.index, stepper.playing]).toEqual([3, false])
  })
})

describe("StepperControls", () => {
  it("shows and names the opening step without JavaScript", () => {
    expect(renderToStaticMarkup(<Steps initial={1} />)).toContain("Step 2 of 4: running")
  })

  it("disables Back at the start and Next at the end", async () => {
    await mount(<Steps initial={0} />)
    const disabled = () => ["Start over", "Back", "Next", "Play"].map((n) => button(n).disabled)
    expect(disabled()).toEqual([true, true, false, false])
    await press("Next")
    expect(disabled()).toEqual([false, false, false, false])
    await press("Next")
    await press("Next")
    expect(disabled()).toEqual([false, false, true, false])
  })

  it("starts over from the first step, even when it opened on the last", async () => {
    await mount(<Steps />)
    await press("Start over")
    expect(announced()).toBe("Step 1 of 4: called")
  })

  it("moves focus on when the pressed button disables itself", async () => {
    await mount(<Steps initial={2} />)
    await press("Next")
    expect(document.activeElement).toBe(button("Back"))
    await press("Start over")
    expect(document.activeElement).toBe(button("Next"))
  })

  it("shows each step while playing but announces only the last", async () => {
    await mount(<Steps initial={0} />)
    await press("Play")
    expect([shown(), announced()]).toEqual(["Step 1 of 4: called", ""])
    expect(document.activeElement).toBe(button("Stop"))
    await tick()
    expect([shown(), announced()]).toEqual(["Step 2 of 4: running", ""])
    await tick()
    await tick()
    expect(announced()).toBe("Step 4 of 4: settled")
  })

  it.each([
    ["Next", "Back"],
    ["Stop", "Play"],
  ])("keeps focus when play ends on %s, on %s", async (name, expected) => {
    await mount(<Steps initial={0} />)
    await press("Play")
    button(name).focus()
    for (let i = 0; i < 3; i++) await tick()
    expect(document.activeElement).toBe(button(expected))
  })

  it("leaves focus alone when play ends and the reader is elsewhere", async () => {
    await mount(<Steps initial={0} />)
    await press("Play")
    button("Stop").blur()
    for (let i = 0; i < 3; i++) await tick()
    expect(document.activeElement).toBe(document.body)
  })

  it("replays from the first step when Play is pressed at the end", async () => {
    await mount(<Steps />)
    await press("Play")
    expect([shown(), announced()]).toEqual(["Step 1 of 4: called", ""])
    expect(document.activeElement).toBe(button("Stop"))
    for (let i = 0; i < 3; i++) await tick()
    expect(announced()).toBe("Step 4 of 4: settled")
    expect(button("Play").disabled).toBe(false)
  })

  it("disables Play only where it would change nothing", async () => {
    await mount(<Steps length={1} />)
    expect(button("Play").disabled).toBe(true)
    media.restore()
    media = stubMatchMedia({ [REDUCE]: true })
    await mount(<Steps />)
    expect(button("Play").disabled).toBe(true)
    await press("Back")
    expect(button("Play").disabled).toBe(false)
    await press("Next")
    await act(async () => media.change({ [REDUCE]: false }))
    expect(button("Play").disabled).toBe(false)
  })

  it("announces the jump Play makes under reduced motion, and keeps focus", async () => {
    media.restore()
    media = stubMatchMedia({ [REDUCE]: true })
    await mount(<Steps initial={0} />)
    await press("Play")
    expect(announced()).toBe("Step 4 of 4: settled")
    expect(document.activeElement).toBe(button("Back"))
  })
})
