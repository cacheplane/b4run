// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server"
import { expect, it } from "vitest"
import tourSources from "../homepage/tour/tour-sources.json"
import { AppWindow } from "./AppWindow"
import { APP_WINDOW_LABEL } from "./WindowPicture"

const container = document.createElement("div")
container.innerHTML = renderToStaticMarkup(<AppWindow />)
const picture = container.querySelector("[role='img']")
const text = picture?.textContent ?? ""

it("is one named image with nothing focusable inside", () => {
  expect(container.children).toHaveLength(1)
  expect(picture?.getAttribute("aria-label")).toBe(APP_WINDOW_LABEL)
  for (const phrase of ["need you", "Allow once", "support-bot", "step three of four"])
    expect(APP_WINDOW_LABEL).toContain(phrase)
  expect(picture?.querySelector("a, button, input, [tabindex]")).toBeNull()
  expect([...(picture?.children ?? [])].map((c) => c.getAttribute("aria-hidden"))).toEqual(["true"])
})

it("counts the threads and tasks it shows", () => {
  const tiles = [...text.matchAll(/(\d)(?:Need you|Working|Finished)/g)].map((m) => Number(m[1]))
  const rows = [...(picture?.querySelectorAll("[data-thread]") ?? [])].map((r) => r.textContent)
  expect(tiles).toEqual([2, 2, 1])
  expect(rows.filter((row) => row?.endsWith(", working"))).toHaveLength(2)
  expect(text).toContain("4 running")
  expect(text).toContain("npm test0:41")
})

it("shows only what the app shows, and a tested source file", () => {
  // b4app D-391 and D-399: no thread header or menu, no sync status, one plain field.
  expect(text).not.toMatch(/Generation|Saved|···|Message Codex/)
  expect(picture?.querySelector("pre")?.textContent).toBe(tourSources.greet.trimEnd())
})
