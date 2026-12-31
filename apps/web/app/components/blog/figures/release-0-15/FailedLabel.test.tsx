// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server"
import { expect, it } from "vitest"
import { FailedLabel } from "./FailedLabel"

it("shows the failed row without and with display.failed", () => {
  document.body.innerHTML = renderToStaticMarkup(<FailedLabel />)
  const panes = [...document.querySelectorAll('[role="group"]')].map((pane) => [
    pane.getAttribute("aria-label"),
    pane.querySelector("[data-row] > span")?.textContent,
    pane.querySelector("[data-row] > small")?.textContent,
  ])
  expect(panes).toEqual([
    ["Without display.failed", "searchCorpus failed", "failed"],
    ["With display.failed", "Couldn't find KXYZ", "failed"],
  ])
})
