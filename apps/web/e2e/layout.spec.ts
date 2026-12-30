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
  { path: "/app" },
  { path: "/app/help/iphone" },
  { path: "/framework" },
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
  { path: "/docs/app/iphone" }, // three iPhone screenshots in a row
  { path: "/docs/api" },
  { path: "/docs/api/sdk" },
  { path: "/docs/api/ag-ui" },
]

/** The regions that scroll sideways on purpose. Their contents may be wider. */
const SCROLL_REGIONS = [
  "[data-prose-table]", // docs and blog tables
  "pre", // code blocks
  'figure > section[aria-label$="Screenshot"]', // the landing pages' captures, on a phone
  'section[aria-label="iPhone app screenshots"]', // three phones in a row, on a phone
  "[data-code-tabs]", // a code group's file tabs
  '[data-ui="copy-command"] > button > span', // a command stays on one line
  'figure > section[aria-label$=", diagram"]', // blog architecture diagrams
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

/** The home film: its picture, subtitles, chapters and controls. */
const film = (page: Page) => page.getByRole("group", { name: "Film", exact: true })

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

  test("mobile search results and Download fit above the phone keyboard", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await open(page, { path: "/docs/configuration" })
    await page.getByRole("button", { name: "Open menu" }).click()
    const menu = page.getByRole("dialog", { name: "Site menu" })
    await menu.getByRole("searchbox").fill("agent")
    const last = menu.locator('a[href^="/docs/"]').last()
    await expect(last).toBeVisible()
    await page.evaluate(() => {
      const viewport = window.visualViewport
      if (!viewport) throw new Error("Missing visual viewport")
      Object.defineProperties(viewport, { height: { value: 460 }, offsetTop: { value: 20 } })
      viewport.dispatchEvent(new Event("resize"))
    })
    await last.scrollIntoViewIfNeeded()
    const download = menu.getByRole("link", { name: "Download", exact: true })
    const footer = await download.evaluate((el) => el.getBoundingClientRect().toJSON())
    expect(footer.bottom).toBeLessThanOrEqual(480)
    expect(await last.evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(
      footer.top,
    )
    expect(
      await menu
        .getByRole("button", { name: "Close menu" })
        .evaluate((el) => el.getBoundingClientRect().top),
    ).toBeGreaterThanOrEqual(20)
  })

  for (const path of ["/", "/docs/configuration", "/docs/api/sdk"]) {
    for (const width of [320, 375]) {
      test(`mobile menu on ${path} at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 812 })
        const problems = await open(page, { path })
        await page.getByRole("button", { name: "Open menu" }).click()
        const menu = page.getByRole("dialog", { name: "Site menu" })
        await expect(menu).toBeVisible()

        expectNone(await overflow(page), "elements past the viewport's edge")
        const tabs = menu.getByRole("tab")
        await expect(tabs).toHaveText(["Workspace", "Framework", "Docs"])
        await expect(menu.getByRole("tab", { selected: true })).toHaveText(
          path === "/" ? "Workspace" : "Docs",
        )
        for (const tab of await tabs.all()) {
          await tab.click()
          await expect(menu.getByRole("link", { name: "Download", exact: true })).toBeInViewport()
          expectNone(await menu.evaluate(touchTargetViolations), "menu touch targets")
        }
        await expect(menu.getByRole("tab")).toHaveCount(3)
        await expect(menu.getByRole("button", { name: /^(App|Framework) docs$/ })).toHaveCount(0)
        if (path !== "/") {
          await expect(menu.locator('[aria-current="page"]')).toHaveAttribute("href", path)
          await expect(menu.getByText("On this page", { exact: true })).toHaveCount(0)
          await expect(menu.getByText("Page actions", { exact: true })).toHaveCount(0)
        }
        await menu.getByText("Install and connect agents", { exact: true }).click()
        await expect(menu.getByText("Install and sign in")).toBeVisible()
        await menu.getByText("Routes and tools", { exact: true }).click()
        await expect(menu.getByRole("link", { name: "Tools", exact: true })).toBeVisible()
        expect(new URL(page.url()).pathname).toBe(path)
        await tabs.last().focus()
        await page.keyboard.press("ArrowRight")
        await expect(tabs.first()).toBeFocused()
        await expect(tabs.first()).toHaveAttribute("aria-selected", "true")
        await page.keyboard.press("Escape")
        await expect(menu).toBeHidden()
        if (path !== "/") {
          await expect(page.locator("main [data-mobile-docs-toc]")).toBeHidden()
          await expect(page.locator("main [data-copy-page]")).toBeVisible()
          await page.getByRole("button", { name: "More page actions" }).click()
          await expect(page.getByRole("menuitem", { name: /View as Markdown/ })).toHaveAttribute(
            "href",
            path.replace("/docs/", "/api/markdown/"),
          )
          await page.keyboard.press("Escape")
        }
        expectNone(problems, "console errors")
      })
    }
  }
})

test(`/ film as a list under reduced motion`, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.setViewportSize({ width: 375, height: 900 })
  const problems = await open(page, { path: "/" })
  const section = film(page)
  await section.getByRole("img").evaluate((node) => node.scrollIntoView({ block: "center" }))
  await expect(section.getByRole("listitem")).toHaveCount(15)
  const list = await section.getByRole("list").boundingBox()
  expect(list?.width).toBeGreaterThan(300)
  await expect(section.locator("video")).not.toBeVisible()
  await expect(section.locator("video")).not.toHaveAttribute("src")
  // Once a narrated film is published it can be asked for, and nothing else can.
  const sound = (await page.request.head("/media/home/save-to-running-wide-voice.mp4")).ok()
  await expect(section.getByRole("button")).toHaveText(sound ? ["Play with sound"] : [])
  expectNone(problems, "console errors")
})

/**
 * The landing pages, and the tallest each may be on a 375px phone. Under reduced
 * motion / and /app also list the narrated film's 15 lines. The home page's hero
 * is words alone, and its window comes after it.
 */
const LANDINGS = [
  { path: "/", tallest: 20_000, heroFilm: false },
  { path: "/app", tallest: 15_000, heroFilm: true },
  { path: "/framework", tallest: 12_500, heroFilm: true },
] as const

for (const { path, tallest, heroFilm } of LANDINGS) {
  test.describe(`the landing page ${path}`, () => {
    test.use({ contextOptions: { reducedMotion: "reduce" } })

    for (const width of [320, 375, 768, 1024, 1440]) {
      test(`stays still and in bounds at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 })
        await page.addInitScript(() => {
          const shifts: number[] = []
          Object.assign(window, { shifts })
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries())
              shifts.push((entry as PerformanceEntry & { value: number }).value)
          }).observe({ type: "layout-shift", buffered: true })
        })
        const problems = await open(page, { path })

        // Bring every lazy image in before measuring.
        await page.evaluate(async () => {
          for (let y = 0; y < document.body.scrollHeight; y += 500) {
            window.scrollTo(0, y)
            await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
          }
          window.scrollTo(0, 0)
        })
        const main = page.locator("main")
        // Zero to two decimal places. What is left is the web font replacing its fallback in
        // the header and the command chip, a few pixels sideways.
        expect(
          await page.evaluate(() =>
            (window as unknown as { shifts: number[] }).shifts.reduce((a, b) => a + b, 0),
          ),
        ).toBeLessThan(0.0015)
        expectNone(await overflow(page), "elements past the viewport's edge")
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
        if (width < 1024) {
          expectNone(await main.evaluate(touchTargetViolations), "touch targets")
        }
        if (width === 375) {
          expect(
            await page.evaluate(() => document.documentElement.scrollHeight),
          ).toBeLessThanOrEqual(tallest)
        }
        if (width === 1440 && heroFilm) {
          const film = await main
            .locator("section")
            .first()
            .locator("img:visible")
            .first()
            .boundingBox()
          expect(film && film.y + film.height).toBeLessThan(900)
        }
        expectNone(problems, "console errors")
      })
    }
  })
}

test.describe("the Agent Workspace page's capabilities", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } })

  test("shows one view of each on a phone, and switches it", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const problems = await open(page, { path: "/app" })
    const cards = page.getByRole("article")
    await expect(cards).toHaveCount(7)
    for (const card of await cards.all()) {
      const views = card.locator("[data-view]")
      for (const radio of await card.getByRole("radio").all()) {
        await radio.check()
        await expect(views.filter({ visible: true })).toHaveCount(1)
        await expect(
          card.locator(`[data-view="${await radio.getAttribute("value")}"]`),
        ).toBeVisible()
        expectNone(await overflow(page), "elements past the viewport's edge")
      }
    }
    const attended = page.getByRole("article", { name: "Attended." })
    await attended.getByRole("radio", { name: "Try it" }).check()
    await attended.getByRole("button", { name: "Allow once" }).click()
    await expect(attended.getByRole("status")).toContainText("Allowed once.")
    expectNone(problems, "console errors")
  })
})

test.describe("the Agent Workspace page's cards keep their height", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } })

  // At 320px the capture stays about 600px wide to be read, and the demos wrap: taller than the film.
  for (const [width, most] of [
    [320, 90],
    [375, 4],
    [768, 4],
    [1024, 4],
    [1440, 4],
  ] as const) {
    test(`whichever view is chosen at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await open(page, { path: "/app" })
      for (const card of await page.getByRole("article").all()) {
        const heights: number[] = []
        for (const radio of await card.getByRole("radio").all()) {
          await radio.check()
          heights.push((await card.boundingBox())?.height ?? 0)
        }
        expect(
          Math.max(...heights) - Math.min(...heights),
          `${await card.getByRole("heading").textContent()} ${heights.join(", ")}`,
        ).toBeLessThan(most)
      }
    })
  }
})

test.describe("the Agent Workspace page without JavaScript", () => {
  test.use({ javaScriptEnabled: false })

  test("reads in full and still switches views", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto("/app")
    await expect(page.getByRole("article")).toHaveCount(7)
    const hero = page.locator("main > section").first()
    await expect(hero.locator("img")).toBeVisible()
    await expect(hero.locator("video[src]")).toHaveCount(0)
    const saved = page.getByRole("article", { name: "Saved." })
    const poster = saved.locator('img[src$="app-saved-wide.png"]')
    await expect(poster).toBeVisible()
    await saved.getByRole("radio", { name: "Try it" }).check()
    await expect(poster).toBeHidden()
    await expect(saved.getByRole("img", { name: /Project sync sheet/ })).toBeVisible()
    await page.getByText("Where do my agents run?").click()
    await expect(page.getByText("so the Mac has to be awake")).toBeVisible()
  })
})

test.describe("the framework page", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } })

  test("shows one view of each capability on a phone, and switches it", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await open(page, { path: "/framework" })
    const cards = page.getByRole("article")
    await expect(cards).toHaveCount(7)
    for (const card of await cards.all()) {
      await expect(card.locator("video")).toBeVisible()
      await expect(card.locator("pre")).toBeHidden()
      await card.getByRole("radio", { name: "Code" }).check()
      await expect(card.locator("video")).toBeHidden()
      await expect(card.locator("pre")).toBeVisible()
    }
    const guarded = page.getByRole("article", { name: "Guarded." })
    await guarded.getByRole("radio", { name: "In Agent Workspace" }).check()
    await expect(guarded.locator("pre")).toBeHidden()
    await expect(guarded.getByRole("img", { name: /Allow once and Deny/ })).toBeVisible()
    expectNone(await overflow(page), "elements past the viewport's edge")
  })
})

test.describe("the framework page without JavaScript", () => {
  test.use({ javaScriptEnabled: false })

  test("reads in full and still switches views", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto("/framework")
    await expect(page.getByRole("heading", { level: 3 }).first()).toBeVisible()
    await expect(page.getByRole("article")).toHaveCount(7)
    // The film never loads; its poster and its description are in the page.
    const hero = page.locator("main > section").first()
    await expect(hero.locator("img")).toBeVisible()
    await expect(hero.locator('video[aria-label*="refundOrder.ts tool"]')).toHaveCount(1)
    await expect(hero.locator("video[src]")).toHaveCount(0)
    const visible = page.getByRole("article", { name: "Visible." })
    const poster = visible.locator('img[src$="visible-wide.png"]')
    await expect(poster).toBeVisible()
    await visible.getByRole("radio", { name: "Code" }).check()
    await expect(poster).toBeHidden()
    await expect(visible.locator("pre")).toBeVisible()
    await visible.getByRole("radio", { name: "In Agent Workspace" }).check()
    await expect(visible.getByRole("img", { name: /2 steps/ })).toBeVisible()
    await page.getByText("Can I keep my existing graph?").click()
    await expect(page.getByText("move one graph at a time")).toBeVisible()
  })
})

test.describe("layout with motion", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } })

  test("/framework plays only the film in view, and never loads a hidden one", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, { path: "/framework" })
    const durable = page.getByRole("article", { name: "Durable." })
    // Chosen before the card comes near, so its film has nothing to fetch.
    await durable.getByRole("radio", { name: "Code" }).evaluate((radio: HTMLInputElement) => {
      radio.click()
    })
    const playing = () =>
      page.evaluate(() =>
        [...document.querySelectorAll("video")]
          .filter((video) => !video.paused)
          .map((video) => video.getAttribute("src")),
      )
    const files = page.getByRole("article", { name: "Files." })
    const guarded = page.getByRole("article", { name: "Guarded." })
    const centre = (node: Element) => node.scrollIntoView({ block: "center" })
    await files.locator("video").evaluate(centre)
    await expect.poll(playing).toEqual(["/media/framework/files-wide.mp4"])
    await files.getByRole("radio", { name: "Code" }).check()
    await expect.poll(playing).not.toContain("/media/framework/files-wide.mp4")
    await guarded.locator("video").evaluate(centre)
    await expect.poll(playing).toEqual(["/media/framework/guarded-wide.mp4"])
    await durable.locator("pre").evaluate(centre)
    await expect.poll(playing).not.toContain("/media/framework/guarded-wide.mp4")
    await expect(durable.locator("video")).not.toHaveAttribute("src")
    await durable.getByRole("radio", { name: "Film" }).check()
    await expect.poll(playing).toEqual(["/media/framework/durable-wide.mp4"])
  })

  test("/app plays only the film in view, and never loads a hidden one", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, { path: "/app" })
    const playing = () =>
      page.evaluate(() =>
        [...document.querySelectorAll("video")]
          .filter((video) => !video.paused)
          .map((video) => video.getAttribute("src")),
      )
    const attended = page.getByRole("article", { name: "Attended." })
    const saved = page.getByRole("article", { name: "Saved." })
    const centre = (node: Element) => node.scrollIntoView({ block: "center" })
    // Chosen before the card comes near, so its film has nothing to fetch.
    await saved.getByRole("radio", { name: "Try it" }).evaluate((radio: HTMLInputElement) => {
      radio.click()
    })
    await attended.locator("video").evaluate(centre)
    await expect.poll(playing).toEqual(["/media/app/app-attended-wide.mp4"])
    await attended.getByRole("radio", { name: "Try it" }).check()
    await expect.poll(playing).not.toContain("/media/app/app-attended-wide.mp4")
    await saved.getByRole("img", { name: /Project sync sheet/ }).evaluate(centre)
    await expect(saved.locator("video")).not.toHaveAttribute("src")
    await saved.getByRole("radio", { name: "Film" }).check()
    await expect.poll(playing).toEqual(["/media/app/app-saved-wide.mp4"])
  })

  for (const { chapter: name, file } of [
    { chapter: "Follow your agents from your iPhone.", file: "iphone" },
    { chapter: "Your agents in one Mac app.", file: "mac" },
  ])
    test(`/ plays only the ${file} recording in view, and pauses it`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 })
      await open(page, { path: "/" })
      const chapter = page.getByRole("region", { name })
      const films = chapter.locator("video")
      // The chapter shows screenshots until its recordings are published.
      test.skip((await films.count()) === 0, `no ${file} recording is published`)
      const playing = () =>
        page
          .locator("main video")
          .evaluateAll((videos) =>
            (videos as HTMLVideoElement[])
              .filter((v) => !v.paused)
              .map((v) => v.getAttribute("src")),
          )
      for (const film of await films.all()) await expect(film).not.toHaveAttribute("src")
      for (const film of await films.all()) {
        await film.evaluate((node) => node.scrollIntoView({ block: "center" }))
        await expect(film).toHaveAttribute(
          "src",
          new RegExp(`^/media/app/${file}-clip-\\w+\\.mp4$`),
        )
        // Two of the Mac's cards fit on a screen; what plays is always in view.
        await expect.poll(playing).toContain(await film.getAttribute("src"))
        const hidden = await page.locator("main video").evaluateAll((videos) =>
          (videos as HTMLVideoElement[])
            .filter((video) => {
              const { top, bottom } = video.getBoundingClientRect()
              return !video.paused && (bottom <= 0 || top >= window.innerHeight)
            })
            .map((video) => video.getAttribute("src")),
        )
        expect(hidden).toEqual([])
      }
      const first = films.first()
      await first.evaluate((node) => node.scrollIntoView({ block: "center" }))
      await expect.poll(playing).toContain(await first.getAttribute("src"))
      await chapter
        .getByRole("button", { name: /^Pause the/ })
        .first()
        .click()
      await expect.poll(playing).not.toContain(await first.getAttribute("src"))
    })

  for (const width of [320, 375, 767]) {
    test(`/ shows the iPhone app in place of the window at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 812 })
      const problems = await open(page, { path: "/" })
      const section = page.getByRole("region", { name: "The Agent Workspace app" })
      const mac = section.locator('[data-display="mac"]')
      const phone = section.locator('[data-display="phone"]')
      await expect(mac).toBeHidden()
      const picture = phone.locator("[data-phone-frame]")
      // A recording has the description, and its poster is decoration.
      const described = phone.locator('video[aria-label*="iPhone"], img[alt*="iPhone"]')
      await expect(described).toHaveCount(1)
      const box = await picture.boundingBox()
      expect(box?.width).toBeGreaterThanOrEqual(260)
      expect(box?.width).toBeLessThanOrEqual(280)
      expect(Math.abs((box?.x ?? 0) + (box?.width ?? 0) / 2 - width / 2)).toBeLessThan(1)
      // The top of the phone is on the first screen, under the words and the button.
      if (width === 375) expect(box?.y).toBeLessThan(812 - 44)

      await picture.evaluate((node) => node.scrollIntoView({ block: "center" }))
      if ((await phone.locator("video").count()) > 0)
        await expect(phone.locator("video[data-ready]")).toBeAttached()
      // Longer than the window waits before it starts.
      await page.waitForTimeout(1500)
      await expect(mac.locator("[data-playing], [data-unasked]")).toHaveCount(0)
      await expect(section.getByRole("button", { name: /the animation$/ })).toHaveCount(0)
      expect((await picture.boundingBox())?.height).toBe(box?.height)
      expectNone(await overflow(page), "elements past the viewport's edge")
      expectNone(problems, "console errors")
    })
  }

  test("/ hub commands change without moving the page", async ({ page }) => {
    for (const width of [320, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      const problems = await open(page, { path: "/" })
      const chapter = page.getByRole("region", { name: "One hub between your Mac and iPhone." })
      const height = () => chapter.evaluate((node) => node.clientHeight)
      const before = await height()
      await chapter.getByRole("tab", { name: "Helm" }).click()
      await expect(chapter.getByRole("tabpanel")).toHaveCount(1)
      await expect(chapter.getByRole("tabpanel")).toContainText("helm install b4hub")
      expect(await height(), `chapter height at ${width}px`).toBe(before)
      // Every word of the two diagrams is inside its own box.
      await expect(chapter.getByRole("img")).toHaveCount(2)
      expect(
        await chapter
          .getByRole("img")
          .evaluateAll(
            (nodes) =>
              nodes
                .flatMap((node) => [...node.querySelectorAll("span, code")])
                .filter((s) => s.scrollWidth > s.clientWidth + 1).length,
          ),
      ).toBe(0)
      expectNone(await overflow(page), "elements past the viewport's edge")
      if (width < 1024) expectNone(await chapter.evaluate(touchTargetViolations), "touch targets")
      const { violations } = await new AxeBuilder({ page })
        .include('section[aria-labelledby="hub-title"]')
        .analyze()
      expectNone(
        violations.map(({ id, impact }) => `${impact} ${id}`),
        "axe violations",
      )
      expectNone(problems, "console errors")
    }
  })

  // Home's window plays by itself once enough of it shows. Its steps come from a
  // timer, so wait for the states and never for a time.
  for (const width of [768, 1440]) {
    test(`/ playing at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      const problems = await open(page, { path: "/" })
      const section = page.getByRole("region", { name: "The Agent Workspace app" })
      await expect(section.locator('[data-display="phone"]')).toBeHidden()
      await expect(section.locator("video[src]")).not.toBeAttached()
      // Nor is the hidden phone's poster fetched, though a phone loads it at once.
      expect(
        await section
          .locator('[data-display="phone"] img')
          .evaluateAll((all) =>
            all.map((img) => (img as HTMLImageElement).currentSrc.slice(0, 10)),
          ),
      ).toEqual(["data:image"])
      const picture = section.getByRole("img")
      await picture.evaluate((node) => node.scrollIntoView({ block: "center" }))
      const size = () =>
        picture.evaluate((node) => [
          node.clientWidth,
          node.clientHeight,
          document.documentElement.scrollHeight,
        ])
      const before = await size()

      const early = section.locator("[data-unasked]")
      await expect(early).toBeAttached()
      expect(await size(), "window and page size during the run").toEqual(before)
      expectNone(await overflow(page), "elements past the viewport's edge")
      // To the finished picture, then round again.
      await expect(early).not.toBeAttached({ timeout: 15_000 })
      expect(await size(), "window and page size after the run").toEqual(before)
      await expect(early).toBeAttached({ timeout: 15_000 })

      await section.getByRole("button", { name: "Pause the animation" }).click()
      await expect(section.getByRole("button", { name: "Play the animation" })).toBeVisible()
      await expect(section.locator("[data-playing]")).not.toBeAttached()
      const { violations } = await new AxeBuilder({ page })
        .include('section[aria-label="The Agent Workspace app"]')
        .analyze()
      expectNone(
        violations.map(({ id, impact }) => `${impact} ${id}`),
        "axe violations while paused",
      )
      expectNone(problems, "console errors")
    })
  }

  // Not every Chromium build decodes H.264. One that cannot keeps the poster.
  for (const width of [375, 1440]) {
    test(`/ film at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      const problems = await open(page, { path: "/" })
      const section = film(page)
      const frame = section.getByRole("img")
      const size = () => frame.evaluate((node) => [node.clientWidth, node.clientHeight])
      const before = await size()
      await expect(section.locator("video")).not.toHaveAttribute("src")
      await frame.evaluate((node) => node.scrollIntoView({ block: "center" }))

      if (await page.evaluate(() => document.createElement("video").canPlayType("video/mp4"))) {
        await expect(section.locator("video[data-ready]")).toBeAttached()
        await section.getByRole("button", { name: "Pause the film" }).click()
        await expect
          .poll(() => section.locator("video").evaluate((v) => (v as HTMLVideoElement).paused))
          .toBe(true)
      } else {
        await expect(section.locator("video")).not.toBeAttached()
        await expect(section.locator("img")).toBeVisible()
      }
      expect(await size(), "frame size").toEqual(before)
      expectNone(await overflow(page), "elements past the viewport's edge")
      expectNone(await section.evaluate(touchTargetViolations), "film touch targets")
      const { violations } = await new AxeBuilder({ page })
        .include('[role="group"][aria-label="Film"]')
        .analyze()
      expectNone(
        violations.map(({ id, impact }) => `${impact} ${id}`),
        "axe violations",
      )
      expectNone(problems, "console errors")
    })
  }

  for (const width of [375, 1440]) {
    test(`/ film subtitles at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.addInitScript(() => {
        const shifts: number[] = []
        Object.assign(window, { shifts })
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries())
            shifts.push((entry as PerformanceEntry & { value: number }).value)
        }).observe({ type: "layout-shift", buffered: true })
      })
      const problems = await open(page, { path: "/" })
      const section = film(page)
      await section.getByRole("img").evaluate((n) => n.scrollIntoView({ block: "center" }))
      const video = section.locator("video")
      await expect(section.locator("video[data-ready]")).toBeAttached()
      const line = section.locator("[data-current]")
      const frame = section.locator('[data-ui="frame"]')
      const height = () => frame.evaluate((node) => node.clientHeight)
      const seek = (time: number) =>
        video.evaluate((node, t) => {
          ;(node as HTMLVideoElement).currentTime = t
        }, time)

      await seek(3)
      await expect(line).toHaveText("Every agent I build with B4 is just a folder on my Mac.")
      const before = await height()
      await page.evaluate(() => (window as unknown as { shifts: number[] }).shifts.splice(0))
      await seek(53)
      await expect(line).toContainText("it stops and asks me.")
      expect(
        await line.evaluate((n) => n.scrollWidth <= n.clientWidth || n.clientWidth === 0),
      ).toBe(true)
      expect(await height(), "frame height between lines").toBe(before)

      await section.getByRole("button", { name: "Subtitles" }).click()
      await expect(line).not.toBeAttached()
      expect(await height(), "frame height without subtitles").toBe(before)
      expect(
        await page.evaluate(() => (window as unknown as { shifts: number[] }).shifts),
        "layout shifts",
      ).toEqual([])
      expectNone(problems, "console errors")
    })
  }

  for (const width of [375, 1440]) {
    test(`/ film chapters at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.addInitScript(() => {
        const shifts: number[] = []
        Object.assign(window, { shifts })
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries())
            shifts.push((entry as PerformanceEntry & { value: number }).value)
        }).observe({ type: "layout-shift", buffered: true })
      })
      const problems = await open(page, { path: "/" })
      const section = film(page)
      const video = section.locator("video")
      const time = () => video.evaluate((v) => (v as HTMLVideoElement).currentTime)
      await section.getByRole("img").evaluate((n) => n.scrollIntoView({ block: "center" }))
      await expect(section.locator("video[data-ready]")).toBeAttached()
      const rail = section.getByRole("list", { name: "Chapters" })
      // All in sight: one row, and on a phone two rows of three.
      const rows = await rail
        .getByRole("button")
        .evaluateAll((all) => new Set(all.map((b) => b.getBoundingClientRect().top)).size)
      expect(rows).toBe(width < 768 ? 2 : 1)
      const size = () => section.evaluate((n) => [n.clientWidth, n.clientHeight])
      const before = await size()
      await page.evaluate(() => (window as unknown as { shifts: number[] }).shifts.splice(0))

      // By pointer, playing on.
      const sync = rail.getByRole("button", { name: "Sync" })
      await sync.click()
      await expect(sync).toHaveAttribute("aria-current", "true")
      await expect(section.locator("[data-current]")).toHaveText(/^I save, and that/)
      expect(await video.evaluate((v) => (v as HTMLVideoElement).paused)).toBe(false)
      // By keyboard, paused.
      await section.getByRole("button", { name: "Pause the film" }).click()
      await sync.focus()
      await page.keyboard.press("Tab")
      await page.keyboard.press("Enter")
      const deploy = rail.getByRole("button", { name: "Deploy" })
      await expect(deploy).toBeFocused()
      await expect(deploy).toHaveAttribute("aria-current", "true")
      await expect(section.locator("[data-current]")).toHaveText(/^From there/)
      const at = await time()
      expect(at).toBeGreaterThan(30)
      expect(await video.evaluate((v) => (v as HTMLVideoElement).paused)).toBe(true)

      expect(await size(), "size of the film and its chapters").toEqual(before)
      expect(
        await page.evaluate(() => (window as unknown as { shifts: number[] }).shifts),
        "layout shifts",
      ).toEqual([])
      expectNone(await overflow(page), "elements past the viewport's edge")
      expectNone(await rail.evaluate(touchTargetViolations), "chapter touch targets")
      expectNone(problems, "console errors")
    })
  }

  // A chapter can be picked before the film has fetched anything.
  test("/ film chapter before it plays", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, { path: "/" })
    const section = film(page)
    // Pressed from script, so nothing scrolls the film into view.
    const press = (name: string) =>
      section.getByRole("button", { name }).evaluate((b) => (b as HTMLButtonElement).click())
    await expect(section.locator("video")).not.toHaveAttribute("src")
    await press("Pause the film")
    await press("Deploy")
    await expect(section.locator("video[data-ready]")).toBeAttached()
    expect(
      await section.locator("video").evaluate((v) => (v as HTMLVideoElement).currentTime),
    ).toBeGreaterThan(30)
    await expect(section.getByRole("button", { name: "Play the film" })).toBeAttached()
  })
})
