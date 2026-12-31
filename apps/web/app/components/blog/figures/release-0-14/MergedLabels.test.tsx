// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server"
import { expect, it } from "vitest"
import { MergedLabels } from "./MergedLabels"

it("shows the merged line and its calls, without and with display", () => {
  document.body.innerHTML = renderToStaticMarkup(<MergedLabels />)
  const panes = [...document.querySelectorAll('[role="group"]')].map((pane) => [
    pane.getAttribute("aria-label"),
    pane.querySelector("[data-row]")?.textContent,
    [...pane.querySelectorAll("li")].map((call) => call.textContent),
  ])
  expect(panes).toEqual([
    [
      "Without display",
      "Used lookupAirport 2 times",
      ["Used lookupAirport id: KPAO", "Used lookupAirport id: KSBA"],
    ],
    [
      "With display",
      "Looked up KPAO and KSBA",
      [
        "Looked up KPAO (Palo Alto, field elevation 7 ft) id: KPAO",
        "Looked up KSBA (Santa Barbara, field elevation 14 ft) id: KSBA",
      ],
    ],
  ])
})
