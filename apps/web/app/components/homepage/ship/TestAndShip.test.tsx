// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { recordingEnv } from "../../../../scripts/export-homepage-demos.mjs"
import { type AnimateStub, stubAnimate } from "../motion/animate-stub"
import { REDUCE } from "../motion/media"
import { type MediaStub, stubMatchMedia } from "../motion/media-stub"
import { DeployTargets } from "./DeployTargets"
import { prepareDeployTargets } from "./prepare"
import { buildFor, deployTargets, describeTarget, testReplay } from "./ship-data"
import { TestAndShip } from "./TestAndShip"
import { TestReplay } from "./TestReplay"

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root | undefined
let media: MediaStub | undefined
let animate: AnimateStub
beforeEach(() => {
  animate = stubAnimate()
})
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  media?.restore()
  media = undefined
  animate.restore()
})

const code = await prepareDeployTargets()
const [testRun, evalRun] = testReplay.runs
if (!testRun || !evalRun) throw new Error("The recording has two runs")

async function mount(node: React.ReactNode, reduce: boolean) {
  media = stubMatchMedia({ [REDUCE]: reduce })
  const container = document.createElement("div")
  document.body.replaceChildren(container)
  root = createRoot(container)
  await act(async () => root?.render(node))
  const q = <T extends Element>(selector: string) => {
    const match = container.querySelector<T>(selector)
    if (!match) throw new Error(`No ${selector}`)
    return match
  }
  return {
    container,
    q,
    press: (selector: string) => act(async () => q<HTMLButtonElement>(selector).click()),
    live: () => container.querySelector('[aria-live="polite"]')?.textContent,
  }
}

it("renders both halves complete on the server, with nothing announced", () => {
  const container = document.createElement("div")
  container.innerHTML = renderToString(<TestAndShip code={code} />)
  const section = container.querySelector("section#test-and-ship")
  expect(section?.getAttribute("aria-labelledby")).toBe("test-and-ship-title")
  // Every recorded line is in the log, which is a log but not a live region.
  const log = container.querySelector('[role="log"]')
  expect(log?.getAttribute("aria-live")).toBe("off")
  for (const run of testReplay.runs) {
    expect(log?.textContent).toContain(run.command)
    for (const line of run.lines.filter(Boolean)) expect(log?.textContent).toContain(line)
  }
  expect(
    [...container.querySelectorAll<HTMLInputElement>('input[type="radio"]')].map((input) => [
      input.value,
      input.checked,
    ]),
  ).toEqual(deployTargets.map((target) => [target.id, target.id === "node"]))
  const panels = [...container.querySelectorAll("[data-target]")]
  expect(panels.map((panel) => panel.getAttribute("data-target"))).toEqual(
    deployTargets.map((target) => target.id),
  )
  expect(panels[0]?.textContent).toContain('build: { targets: ["node"] },')
  expect(panels[0]?.textContent).toContain("wrote .b4/build/server.mjs")
  // Kubernetes runs the node build: it names that tab for the config,
  // and shows the recorded output whole.
  const kubernetes = panels.at(-1)?.textContent
  expect(kubernetes).toContain("# same b4.config.ts as node")
  for (const line of buildFor("node").lines) expect(kubernetes).toContain(line)
  expect(kubernetes).toContain("helm install b4-app")
  expect(panels.slice(1).every((panel) => panel.getAttribute("aria-hidden") === "true")).toBe(true)
  expect(container.textContent).toContain(
    "Defaults to node and langsmith until you set build.targets.",
  )
  // No element starts hidden by an inline style: the no-JS page is complete.
  expect(container.querySelector("[style]")).toBeNull()
  // ui.css pads every `pre [data-line]` for docs code blocks; the log must not match it.
  expect(container.querySelector("pre [data-line]")).toBeNull()
  expect(
    [...container.querySelectorAll('[aria-live="polite"]')].map((node) => node.textContent),
  ).toEqual(["", ""])
})

it("records with no model key or token, whatever the shell has set", () => {
  const secrets = [
    "OPENAI_API_KEY",
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_BASE_URL",
    "LANGSMITH_API_KEY",
    "LANGSMITH_TRACING",
    "LANGCHAIN_API_KEY",
    "GITHUB_TOKEN",
    "GH_TOKEN",
    "NPM_TOKEN",
    "NODE_AUTH_TOKEN",
    "npm_config__authToken",
    "DATABASE_URL",
    "AWS_SECRET_ACCESS_KEY",
    "NODE_OPTIONS",
  ]
  for (const name of secrets) vi.stubEnv(name, "not-a-real-secret")
  vi.stubEnv("LC_ALL", "en_US.UTF-8")
  vi.stubEnv("LANG", "en_US.UTF-8")
  const env = recordingEnv()
  for (const name of secrets) expect(env, name).not.toHaveProperty([name])
  expect(Object.values(env)).not.toContain("not-a-real-secret")
  // What the commands need: the shell's tools, home (pnpm's store) and locale.
  for (const name of ["PATH", "HOME", "LANG", "LC_ALL"]) {
    expect(env[name], name).toBe(process.env[name])
  }
  expect(env).toMatchObject({ FORCE_COLOR: "0", NO_COLOR: "1" })
})

it("announces a replay once, at once, and words a repeat differently", async () => {
  const view = await mount(<TestReplay />, true)
  expect(view.live()).toBe("")
  await view.press('[data-replay="test"]')
  expect(view.live()).toBe("Replayed npm test. Tests 1 passed (1).")
  await view.press('[data-replay="test"]')
  expect(view.live()).toBe("Replayed npm test again. Tests 1 passed (1).")
  await view.press('[data-replay="eval"]')
  expect(view.live()).toBe("Replayed b4 eval. PASS greets by name mean=1.00.")
  // Reduced motion: every line shows, and nothing moves.
  expect(animate.started).toEqual([])
})

it("streams the lines in with motion on, and Skip or the next replay shows them all", async () => {
  const view = await mount(<TestReplay />, false)
  const lines = (id: string) => [
    ...view.container.querySelectorAll(`[data-run="${id}"] [data-replay-line]`),
  ]
  const streaming = () => animate.live().map((run) => run.target)
  await view.press('[data-replay="test"]')
  expect(streaming()).toEqual(lines("test"))
  // The `$ command` line streams in first, so a replay visibly starts over.
  expect(streaming()).toHaveLength(testRun.lines.length + 1)
  expect(streaming()[0]?.textContent).toBe(`$ ${testRun.command}`)
  expect(animate.live().map((run) => run.options.delay)).toEqual(
    lines("test").map((_, i) => i * 80),
  )
  await view.press('[data-action="skip"]')
  expect(streaming()).toEqual([])
  expect(view.live()).toBe("Replayed npm test. Tests 1 passed (1).")

  await view.press('[data-replay="test"]')
  await view.press('[data-replay="eval"]')
  expect(streaming()).toEqual(lines("eval"))
  expect(view.live()).toBe("Replayed b4 eval. PASS greets by name mean=1.00.")
})

it("stops a running replay when reduced motion switches on", async () => {
  const view = await mount(<TestReplay />, false)
  await view.press('[data-replay="test"]')
  expect(animate.live()).not.toEqual([])
  await act(async () => media?.change({ [REDUCE]: true }))
  expect(animate.live()).toEqual([])
  // Replays after the switch show every line at once.
  await view.press('[data-replay="eval"]')
  expect(animate.live()).toEqual([])
  expect(view.live()).toBe("Replayed b4 eval. PASS greets by name mean=1.00.")
})

it("puts focus on a replay button when a click leaves it on an ancestor", async () => {
  const view = await mount(<TestReplay />, true)
  const main = document.createElement("main")
  main.tabIndex = -1
  document.body.replaceChildren(main)
  main.append(view.container)
  main.focus()
  await view.press('[data-replay="eval"]')
  expect(document.activeElement).toBe(view.q('[data-replay="eval"]'))
  main.focus()
  await view.press('[data-action="skip"]')
  expect(document.activeElement).toBe(view.q('[data-action="skip"]'))
})

it("switches the deploy target at once, announces it, and keeps the others inert", async () => {
  const view = await mount(<DeployTargets code={code} />, true)
  await act(async () => view.q<HTMLInputElement>('input[value="hono"]').click())
  expect(view.container.querySelector<HTMLInputElement>("input:checked")?.value).toBe("hono")
  const active = view.q('[data-target][data-active="true"]')
  expect(active.getAttribute("data-target")).toBe("hono")
  expect(active.textContent).toContain("wrote wrangler.toml")
  expect(
    [...view.container.querySelectorAll('[data-target]:not([data-active="true"])')].every(
      (node) => node.getAttribute("aria-hidden") === "true" && node.hasAttribute("inert"),
    ),
  ).toBe(true)
  const hono = deployTargets.find((target) => target.id === "hono")
  if (!hono) throw new Error("No hono target")
  expect(view.live()).toBe(describeTarget(hono))
  expect(animate.started).toEqual([])
})

it("fades a target in with motion on, and the next pick or reduced motion stops it", async () => {
  const view = await mount(<DeployTargets code={code} />, false)
  const fading = () => animate.live().map((run) => run.target.getAttribute("data-target"))
  await act(async () => view.q<HTMLInputElement>('input[value="vercel"]').click())
  expect(fading()).toEqual(["vercel"])
  await act(async () => view.q<HTMLInputElement>('input[value="kubernetes"]').click())
  expect(view.q('[data-target][data-active="true"]').getAttribute("data-target")).toBe("kubernetes")
  expect(fading()).toEqual(["kubernetes"])
  await act(async () => media?.change({ [REDUCE]: true }))
  expect(fading()).toEqual([])
  await act(async () => view.q<HTMLInputElement>('input[value="hono"]').click())
  expect(fading()).toEqual([])
})

it("gives focus to the checked radio when a click leaves it on an ancestor", async () => {
  const view = await mount(<DeployTargets code={code} />, true)
  // WebKit moves focus on mousedown to the nearest focusable ancestor.
  const main = document.createElement("main")
  main.tabIndex = -1
  document.body.replaceChildren(main)
  main.append(view.container)
  main.focus()
  await act(async () => view.q<HTMLInputElement>('input[value="langsmith"]').click())
  expect(document.activeElement).toBe(view.q('input[value="langsmith"]'))
  // Focus already in the group stays where the visitor put it.
  view.q<HTMLInputElement>('input[value="langsmith"]').focus()
  await act(async () => view.q<HTMLInputElement>('input[value="node"]').click())
  expect(document.activeElement).toBe(view.q('input[value="langsmith"]'))
})

it("moves focus from the old target's docs link to the newly checked radio", async () => {
  const view = await mount(<DeployTargets code={code} />, true)
  const link = view.q<HTMLAnchorElement>('[data-target="node"] a')
  link.focus()
  expect(document.activeElement).toBe(link)
  // Arrowing is not possible from the link; pick another target as a click would.
  await act(async () => view.q<HTMLInputElement>('input[value="vercel"]').click())
  expect(view.q('[data-target="node"]').hasAttribute("inert")).toBe(true)
  expect(document.activeElement).toBe(view.q('input[value="vercel"]'))
})
