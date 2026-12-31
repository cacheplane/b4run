// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server"
import { expect, it } from "vitest"
import { ApprovedCommand } from "./ApprovedCommand"
import { PROBE } from "./scenario"

it("shows the command once, and what it printed in each place", () => {
  document.body.innerHTML = renderToStaticMarkup(<ApprovedCommand />)
  expect([...document.querySelectorAll("code")].map((code) => code.textContent)).toEqual([
    PROBE.command,
  ])
  const panes = [...document.querySelectorAll('[role="group"]')].map((pane) => [
    pane.getAttribute("aria-label"),
    ...[...pane.querySelectorAll("[data-probe]")].map((row) => [
      row.querySelector("span")?.textContent,
      row.querySelector("samp")?.textContent,
    ]),
  ])
  expect(panes).toEqual([
    [
      "On the host",
      ["The app's own user", "501"],
      ["Yes, beside b4.config.ts", "written"],
      ["Yes", "200"],
    ],
    [
      "In the Docker sandbox",
      ["The sandbox's user", "1000"],
      ["No, not there", "touch: cannot touch '../notes.txt': Read-only file system"],
      ["No", "EAI_AGAIN"],
    ],
  ])
})
