import AxeBuilder from "@axe-core/playwright"
import { expect, type Page, test } from "@playwright/test"

import {
  headerViolations,
  mediaViolations,
  overflowViolations,
  touchTargetViolations,
} from "./measure"

/*
 * Every kind of page, at every width the design is specified for. Run it with
 * `pnpm --dir apps/web test:browser` after a production build (see
 * playwright.config.ts). The assertions are the standard: fix the page rather
 * than loosen one, and give any intended exception a line and a reason below.
 */

const WIDTHS = [320, 375, 768, 1024, 1440, 1920] as const
const AXE_WIDTHS: readonly number[] = [375, 1440]

interface Route {
  readonly path: string
  readonly status?: number
}

const ROUTES: readonly Route[] = [
  // Marketing and text pages, in the shared container.
  { path: "/" },
  { path: "/framework" },
  { path: "/app/download" },
  { path: "/blog" },
  { path: "/blog/first-class-copilotkit" }, // screenshots, code and a table
  { path: "/blog/how-we-built-navlog" }, // wide diagrams
  { path: "/updates" },
  { path: "/privacy" },
  { path: "/this-page-does-not-exist", status: 404 },
  // Docs, edge to edge beside the sidebar.
  { path: "/docs" },
  { path: "/docs/configuration" }, // the longest guide, mostly code
  { path: "/docs/ag-ui" }, // long guide with ten tables, one of them the widest
  { path: "/docs/recipes/flight-planner" },
  { path: "/docs/app/install" },
  { path: "/docs/api" },
  { path: "/docs/api/sdk" },
  { path: "/docs/api/ag-ui" },
]

/** The regions that scroll sideways on purpose. Their contents may be wider. */
const SCROLL_REGIONS = [
  "[data-prose-table]", // docs and blog tables
  "pre", // code blocks
  "[data-code-tabs]", // a code group's file tabs
  '[data-ui="copy-command"] > button > span', // a command stays on one line
  'figure > section[aria-label$=", diagram"]', // blog architecture diagrams
  '[data-tour="chips"]', // the folder tour's chip bar
] as const

/** Elements that may cross the viewport's edge outside a scroll region. */
const OVERFLOW_EXCEPTIONS = [
  // None. Add a selector here only with the reason it is intended.
] as const satisfies readonly string[]

/** Serious or critical axe violations accepted on purpose. */
const AXE_EXCEPTIONS: readonly {
  readonly path: string
  readonly rule: string
  readonly target: string
  readonly reason: string
}[] = [
  // None.
]

/** Opens a route, waits until it is interactive, and returns its problems log. */
async function open(page: Page, { path, status = 200 }: Route): Promise<string[]> {
  const problems: string[] = []
  page.on("pageerror", (error) => problems.push(`uncaught: ${error.message}`))
  page.on("console", (message) => {
    const type = message.type()
    // React reports hydration mismatches as errors; a warning naming one counts too.
    if (type !== "error" && !(type === "warning" && /hydrat/i.test(message.text()))) return
    // The browser logs the 404 page's own status as a failed resource.
    if (status === 404 && new URL(message.location().url).pathname === path) return
    problems.push(`${type}: ${message.text()} (${message.location().url})`)
  })

  const response = await page.goto(path, { waitUntil: "load" })
  expect(response?.status(), `status of ${path}`).toBe(status)
  // React tags each DOM node it owns once that node is hydrated.
  await page.waitForFunction(() =>
    ["body header a", "main", "body footer a"].every((selector) => {
      const element = document.querySelector(selector)
      return element && Object.keys(element).some((key) => key.startsWith("__reactFiber$"))
    }),
  )
  // Fonts change widths, and effects run after hydration: measure after both.
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  })
  return problems
}

const expectNone = (violations: readonly string[], what: string) =>
  expect.soft(violations, what).toEqual([])

const overflow = (page: Page) =>
  page.evaluate(overflowViolations, { scrollRegions: SCROLL_REGIONS, allowed: OVERFLOW_EXCEPTIONS })

test.describe("layout", () => {
  // Reveal and autoplay motion would make the measured frame a matter of timing.
  test.use({ contextOptions: { reducedMotion: "reduce" } })

  for (const route of ROUTES) {
    for (const width of WIDTHS) {
      test(`${route.path} at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 })
        const problems = await open(page, route)

        expectNone(await overflow(page), "elements past the viewport's edge")
        expectNone(
          await page.evaluate(headerViolations, { docs: route.path.startsWith("/docs") }),
          "header height and container edges",
        )
        expectNone(await page.evaluate(mediaViolations), "media without intrinsic dimensions")
        if (width < 1024) {
          expectNone(
            await page.locator("body header").first().evaluate(touchTargetViolations),
            "header touch targets",
          )
        }
        if (AXE_WIDTHS.includes(width)) {
          const { violations } = await new AxeBuilder({ page }).analyze()
          const failures = violations
            .filter(({ impact }) => impact === "serious" || impact === "critical")
            .flatMap(({ id, impact, nodes }) =>
              nodes.map((node) => ({ rule: id, impact, target: node.target.join(" "), node })),
            )
            .filter(
              ({ rule, target }) =>
                !AXE_EXCEPTIONS.some(
                  (e) => e.path === route.path && e.rule === rule && e.target === target,
                ),
            )
            .map(
              ({ rule, impact, target, node }) =>
                `${impact} ${rule}: ${target} (${node.any[0]?.message ?? node.all[0]?.message ?? node.none[0]?.message ?? ""})`,
            )
          expectNone(failures, "serious and critical axe violations")
        }
        expectNone(problems, "console errors")
      })
    }
  }

  for (const path of ["/", "/docs/configuration"]) {
    for (const width of [320, 375]) {
      test(`mobile menu on ${path} at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 812 })
        const problems = await open(page, { path })
        await page.getByRole("button", { name: "Open menu" }).click()
        const menu = page.getByRole("dialog", { name: "Site menu" })
        await expect(menu).toBeVisible()

        expectNone(await overflow(page), "elements past the viewport's edge")
        expectNone(await menu.evaluate(touchTargetViolations), "menu touch targets")
        expectNone(problems, "console errors")
      })
    }
  }
})

// The folder tour pins and animates only on a wide screen with motion allowed,
// which is what most visitors get and what the tests above turn off.
test.describe("layout with motion", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } })

  for (const width of [1440, 1920]) {
    test(`/framework at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      const problems = await open(page, { path: "/framework" })
      await expect(page.locator('[data-pinned="true"]')).toBeVisible()
      expectNone(await overflow(page), "elements past the viewport's edge")
      expectNone(problems, "console errors")
    })
  }
})
