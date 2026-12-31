import { expect, type Page, test } from "@playwright/test"

import { overflowViolations } from "./measure"

/*
 * What a blog post page promises beyond the layout every page shares (see
 * layout.spec.ts): its column widths, its contents list, figures that work by
 * keyboard and read without JavaScript, and figure scripts only their own post loads.
 * The 0.15 post stands for every post: it has an interactive figure (1) and a
 * static one (2).
 */

const POST = "/blog/b4-0-15-give-each-step-a-contract"
/** A post without client figures. Its "Keep reading" links prefetch other posts. */
const OTHER_POST = "/blog/how-we-built-navlog"

/** Figure 1's question: only its own code contains this sentence. */
const QUESTION = "What happened to the call?"

/** The regions of this post that scroll sideways on purpose. */
const SCROLL_REGIONS = ["pre", "[data-code-tabs]", '[data-ui="copy-command"] > button > span']

const article = (page: Page) => page.locator("article.prose-b4")
const sections = (page: Page) => article(page).locator("h2[id]")
const rail = (page: Page) => page.getByRole("navigation", { name: "In this article" })
const mobileContents = (page: Page) => page.locator("[data-mobile-docs-toc]")
const figure = (page: Page, number: number) =>
  page.getByRole("figure", { name: new RegExp(`^Figure ${number}\\.`) })

/** Opens the post, and waits until Figure 1 answers to input and the fonts are in. */
async function openPost(page: Page) {
  const response = await page.goto(POST, { waitUntil: "load" })
  expect(response?.status()).toBe(200)
  // React tags each DOM node it owns once that node is hydrated.
  await page.waitForFunction(() => {
    const radio = document.querySelector('[data-figure] [role="radio"]')
    return radio && Object.keys(radio).some((key) => key.startsWith("__reactFiber$"))
  })
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  })
}

/** The widest match for `selector` in the post, which must have at least one. */
async function widest(page: Page, selector: string): Promise<number> {
  const widths = await article(page)
    .locator(selector)
    .evaluateAll((elements) => elements.map((e) => e.getBoundingClientRect().width))
  expect(widths.length, `matches for ${selector}`).toBeGreaterThan(0)
  return Math.max(...widths)
}

test.describe("post layout", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } })

  for (const width of [320, 768, 1440]) {
    test(`does not scroll sideways at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await openPost(page)
      expect(
        await page.evaluate(overflowViolations, { scrollRegions: SCROLL_REGIONS, allowed: [] }),
      ).toEqual([])
    })
  }

  test("keeps text, code and wide figures to their widths at 1440px", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openPost(page)
    expect.soft(await widest(page, "> p"), "paragraph").toBeLessThanOrEqual(600)
    expect.soft(await widest(page, "> [data-code-frame]"), "code block").toBeLessThanOrEqual(720)
    expect
      .soft(await widest(page, '> [data-figure][data-width="wide"]'), "wide figure")
      .toBeLessThanOrEqual(860)
  })

  test("lists the sections in a rail left of the article at 1440px", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openPost(page)
    await expect(rail(page)).toBeVisible()
    await expect(rail(page).getByRole("link")).toHaveText(await sections(page).allTextContents())
    await expect(mobileContents(page)).toBeHidden()

    const railBox = await rail(page).boundingBox()
    const articleBox = await article(page).boundingBox()
    if (!railBox || !articleBox) throw new Error("the rail or the article has no box")
    expect(railBox.x + railBox.width, "rail's right edge").toBeLessThanOrEqual(articleBox.x)
    expect(railBox.y, "rail starts beside the article, not under it").toBeLessThan(
      articleBox.y + 100,
    )
  })

  test("lists the sections in a disclosure at 768px", async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 900 })
    await openPost(page)
    await expect(rail(page)).toBeHidden()
    await expect(mobileContents(page)).toBeVisible()
    await mobileContents(page).locator("summary").click()
    const links = mobileContents(page).getByRole("link")
    await expect(links).toHaveText(await sections(page).allTextContents())
    await expect(links.first()).toBeVisible()
  })
})

test("Figure 1 works by keyboard and announces each result", async ({ page }) => {
  await openPost(page)
  const group = figure(page, 1).getByRole("radiogroup", { name: QUESTION })
  const status = figure(page, 1).getByRole("status")
  await expect(status).toHaveText("Step 7 of 7: RUN_FINISHED, status cancelled")
  // A screen reader announces changes to a live region, not a region put in its place.
  const region = await status.elementHandle()
  const announces = async (text: string) => {
    await expect(status).toHaveText(text)
    expect(await status.evaluate((now, before) => now === before, region)).toBe(true)
  }

  await group.getByRole("radio", { checked: true }).focus()
  await page.keyboard.press("ArrowRight") // Cancelled is last, so this wraps.
  const completed = group.getByRole("radio", { name: "Completed" })
  await expect(completed).toBeFocused()
  await expect(completed).toBeChecked()
  await announces("Step 3 of 3: TOOL_CALL_RESULT, status completed")

  await page.keyboard.press("Tab")
  await expect(figure(page, 1).getByRole("button", { name: "Start over" })).toBeFocused()
  await page.keyboard.press("Enter")
  await announces("Step 1 of 3: TOOL_CALL_START, status running")
  // Start over is disabled at the start, so the focus moves on to Next.
  await expect(figure(page, 1).getByRole("button", { name: "Next" })).toBeFocused()
  await page.keyboard.press("Enter")
  await announces("Step 2 of 3: TOOL_CALL_END, status running")
})

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false, viewport: { width: 1440, height: 900 } })

  test("both figures show their opening state", async ({ page }) => {
    await page.goto(POST)

    const endings = figure(page, 1)
    await expect(endings.getByRole("radio", { checked: true })).toHaveText("Cancelled")
    await expect(endings.locator('[data-field="status"]')).toHaveText("cancelled")
    const events = endings.getByRole("group", { name: "Events" }).getByRole("listitem")
    await expect(events).toHaveCount(7)
    await expect(events.last()).toHaveText("RUN_FINISHED cancelled")
    await expect(events.last()).toBeVisible()
    await expect(endings.locator("figcaption")).toContainText("its open call becomes cancelled")

    const labels = figure(page, 2)
    for (const name of ["Without display.failed", "With display.failed"]) {
      const row = labels.getByRole("group", { name, exact: true }).locator("[data-row]")
      await expect(row).toBeVisible()
      await expect(row).toContainText("failed")
    }
    await expect(labels.locator("figcaption")).toContainText("Without a failed label")
  })

  test("every section is on the page, but the rail does not list them", async ({ page }) => {
    await page.goto(POST)
    expect(await sections(page).count()).toBeGreaterThan(1)
    for (const section of await sections(page).all()) await expect(section).toBeVisible()
    // PostContents reads the headings after hydration. Once the server renders
    // it, replace this line with the rail assertion from the 1440px test.
    await expect(rail(page)).toHaveCount(0)
  })
})

/** The built scripts `path` loads, prefetches included, by URL path. */
async function scriptsOf(page: Page, path: string): Promise<Set<string>> {
  const scripts = new Set<string>()
  const collect = (url: string) => {
    const { pathname } = new URL(url)
    if (/^\/_next\/static\/.*\.js$/.test(pathname)) scripts.add(pathname)
  }
  page.on("request", (request) => collect(request.url()))
  await page.goto(path, { waitUntil: "networkidle" })
  // Links prefetch as they come into view, so go past all of them.
  await page.evaluate(async () => {
    for (let y = 0; y < document.documentElement.scrollHeight; y += window.innerHeight / 2) {
      window.scrollTo({ top: y, behavior: "instant" })
      await new Promise((done) => setTimeout(done, 100))
    }
  })
  await page.waitForTimeout(1000)
  return scripts
}

// Scripts only: the figures' styles share one small stylesheet with the rest of the blog.
test("a figure's script loads only with the post that shows it", async ({ context, request }) => {
  const load = async (path: string) => {
    const page = await context.newPage()
    try {
      return await scriptsOf(page, path)
    } finally {
      await page.close()
    }
  }
  // Built file names are hashes, so the figure's chunk is known by what it says.
  const figureChunks: string[] = []
  for (const script of await load(POST)) {
    if ((await (await request.get(script)).text()).includes(QUESTION)) figureChunks.push(script)
  }
  expect(figureChunks, "chunks with Figure 1's code").toHaveLength(1)

  for (const path of [OTHER_POST, "/blog", "/docs/getting-started"]) {
    const scripts = await load(path)
    expect(scripts.size, `scripts of ${path}`).toBeGreaterThan(0)
    expect
      .soft(
        figureChunks.filter((chunk) => scripts.has(chunk)),
        `figure chunks ${path} loads`,
      )
      .toEqual([])
  }
})
