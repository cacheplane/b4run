import { expect, type Locator, type Page, test } from "@playwright/test"

import { overflowViolations } from "./measure"

/*
 * What a blog post page promises beyond the layout every page shares (see
 * layout.spec.ts): its column widths, its contents list, figures that work by
 * keyboard and read without JavaScript, and figure scripts only their own post loads.
 * The 0.15 post stands for every post on the page's layout: it has an interactive
 * figure (1) and a static one (2). RELEASE_POSTS lists the rewritten posts, releases and
 * others, whose figures are checked one by one.
 */

const POST = "/blog/b4-0-15-give-each-step-a-contract"

/** Figure 1's question: only its own code contains this sentence. */
const QUESTION = "What happened to the call?"

interface FigureCase {
  readonly number: number
  /** The panes the figure opens with. */
  readonly panes: number
  /** A question with one radio per case. `opening` is the one checked first. */
  readonly choice?: {
    readonly question: string
    readonly options: number
    readonly opening: string
  }
  /** Recorded steps behind Start over, Back and Next. `opening` counts from 1. */
  readonly stepper?: { readonly steps: number; readonly opening: number }
}

/** The rewritten posts, and what their figures are. One with neither control is static. */
const RELEASE_POSTS: readonly {
  readonly path: string
  /** Words only this post's client figures contain, one per figure. */
  readonly code: readonly string[]
  readonly figures: readonly FigureCase[]
}[] = [
  {
    path: "/blog/b4-0-4-release",
    code: ["The mock answers with a tool call", "What did you change?"],
    figures: [
      { number: 1, panes: 2, stepper: { steps: 6, opening: 4 } },
      {
        number: 2,
        panes: 2,
        choice: { question: "What did you change?", options: 3, opening: "Break the tool" },
      },
    ],
  },
  {
    path: "/blog/b4-0-8-framework-around-the-agent",
    code: ["What happens to this call?"],
    figures: [
      {
        number: 1,
        panes: 3,
        choice: { question: "What happens to this call?", options: 4, opening: "issueRefund, $40" },
      },
      { number: 2, panes: 2 },
    ],
  },
  {
    path: "/blog/b4-0-12-the-answer-the-user-sees",
    code: [
      "Where did the client send its schema?",
      "What did after() return?",
      "What did render() do?",
    ],
    figures: [
      {
        number: 1,
        panes: 2,
        choice: {
          question: "Where did the client send its schema?",
          options: 2,
          opening: "A workflow route",
        },
      },
      {
        number: 2,
        panes: 2,
        choice: { question: "What did after() return?", options: 3, opening: "A rejection" },
      },
      {
        number: 3,
        panes: 2,
        choice: {
          question: "What did render() do?",
          options: 2,
          opening: "It threw, then succeeded",
        },
      },
    ],
  },
  {
    path: "/blog/b4-0-13-a-sandbox-per-thread",
    code: ["Which target does the thread name?", "Requests to the worker"],
    figures: [
      {
        number: 1,
        panes: 2,
        choice: {
          question: "Which target does the thread name?",
          options: 4,
          opening: "small, table edited later",
        },
      },
      { number: 2, panes: 2 },
      { number: 3, panes: 2, stepper: { steps: 5, opening: 2 } },
    ],
  },
  {
    path: "/blog/b4-0-14-show-your-work",
    code: ["Empty. The old page held the steps and the card."],
    figures: [
      { number: 1, panes: 2 },
      { number: 2, panes: 2, stepper: { steps: 6, opening: 5 } },
    ],
  },
  {
    path: "/blog/why-we-built-b4",
    code: ["What notices?"],
    figures: [
      { number: 1, panes: 3 },
      {
        number: 2,
        panes: 2,
        choice: {
          question: "You renamed the tool's input. What notices?",
          options: 3,
          opening: "Your test",
        },
      },
    ],
  },
  {
    path: "/blog/app-router-for-ai-agents",
    code: ["Adds one tool and one prompt section"],
    figures: [
      { number: 1, panes: 2, stepper: { steps: 5, opening: 5 } },
      { number: 2, panes: 2 },
    ],
  },
  {
    path: "/blog/eve-validates-the-shape",
    code: ["the new process continues the conversation", "the decision arrives and the tool runs"],
    figures: [
      { number: 1, panes: 2, stepper: { steps: 4, opening: 4 } },
      { number: 2, panes: 2, stepper: { steps: 5, opening: 4 } },
    ],
  },
  {
    path: "/blog/b4-at-the-edge",
    code: ["Where is the pool created?", "The handler returns a Response"],
    figures: [
      {
        number: 1,
        panes: 2,
        choice: { question: "Where is the pool created?", options: 2, opening: "At module scope" },
      },
      { number: 2, panes: 2, stepper: { steps: 7, opening: 2 } },
    ],
  },
  {
    path: "/blog/what-is-a-software-factory",
    code: ["Is it a factory?"],
    figures: [
      {
        number: 1,
        panes: 1,
        choice: { question: "Is it a factory?", options: 5, opening: "SDC, 1970s" },
      },
      { number: 2, panes: 2 },
    ],
  },
  {
    path: "/blog/build-a-code-fixing-agent-you-can-read",
    code: ["kept out of its workspace", "What the export tool found"],
    figures: [
      {
        number: 1,
        panes: 2,
        choice: {
          question: "Which fix would you accept?",
          options: 4,
          opening: "Declare --dry-run",
        },
      },
      {
        number: 2,
        panes: 2,
        choice: {
          question: "What changed after you reviewed it?",
          options: 4,
          opening: "The workspace",
        },
      },
    ],
  },
  {
    path: "/blog/how-we-built-navlog",
    code: ["Ask the performance subagent", "The floor code computed"],
    figures: [
      { number: 1, panes: 2, stepper: { steps: 6, opening: 3 } },
      {
        number: 2,
        panes: 3,
        choice: {
          question: "Which case? The weather is made up.",
          options: 4,
          opening: "IFR at arrival",
        },
      },
    ],
  },
  {
    path: "/blog/20-questions-on-ai-engineering",
    code: ["What the app did with its calls", "What the provider was asked"],
    figures: [
      {
        number: 1,
        panes: 2,
        choice: {
          question: "Which model does the app use?",
          options: 2,
          opening: "Switch to gpt-5.4",
        },
      },
      { number: 2, panes: 2 },
      {
        number: 3,
        panes: 2,
        choice: {
          question: "What happens when the provider returns a 500?",
          options: 3,
          opening: "1 attempt, one 500",
        },
      },
    ],
  },
  {
    path: "/blog/first-class-copilotkit",
    code: ["leave an empty message"],
    figures: [
      { number: 1, panes: 2 },
      {
        number: 2,
        panes: 1,
        choice: { question: "Entry left out", options: 4, opening: "transformMessages" },
      },
    ],
  },
]

/** The regions of these posts that scroll sideways on purpose. */
const SCROLL_REGIONS = ["pre", "[data-code-tabs]", '[data-ui="copy-command"] > button > span']

const article = (page: Page) => page.locator("article.prose-b4")
const sections = (page: Page) => article(page).locator("h2[id]")
const rail = (page: Page) => page.getByRole("navigation", { name: "In this article" })
const mobileContents = (page: Page) => page.locator("[data-mobile-docs-toc]")
const figure = (page: Page, number: number) =>
  page.getByRole("figure", { name: new RegExp(`^Figure ${number}\\.`) })

/** Opens a post, and waits until its figures answer to input and the fonts are in. */
async function openPost(page: Page, path = POST) {
  const response = await page.goto(path, { waitUntil: "load" })
  expect(response?.status()).toBe(200)
  // React tags each DOM node it owns once that node is hydrated.
  await page.waitForFunction(() => {
    const buttons = [...document.querySelectorAll("[data-figure] button")]
    return (
      buttons.length > 0 &&
      buttons.every((button) => Object.keys(button).some((key) => key.startsWith("__reactFiber$")))
    )
  })
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  })
}

/** `links` are the post's sections: same order, same words, and each leads to its heading. */
async function expectSectionLinks(page: Page, links: Locator) {
  await expect(links).toHaveText(await sections(page).allTextContents())
  const ids = await sections(page).evaluateAll((headings) => headings.map(({ id }) => `#${id}`))
  expect(await links.evaluateAll((all) => all.map((a) => a.getAttribute("href")))).toEqual(ids)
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
    // The lower bounds are loose: they catch a column that collapsed.
    for (const [name, selector, min, max] of [
      ["paragraph", "> p", 400, 600],
      ["code block", "> [data-code-frame]", 600, 720],
      ["wide figure", '> [data-figure][data-width="wide"]', 700, 860],
    ] as const) {
      const width = await widest(page, selector)
      expect.soft(width, name).toBeGreaterThanOrEqual(min)
      expect.soft(width, name).toBeLessThanOrEqual(max)
    }
  })

  test("lists the sections in a rail left of the article at 1440px", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openPost(page)
    await expect(rail(page)).toBeVisible()
    await expectSectionLinks(page, rail(page).getByRole("link"))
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
    await expectSectionLinks(page, links)
    await expect(links.first()).toBeVisible()
  })

  test("shows the author's photo without waiting for a scroll", async ({ page }) => {
    await openPost(page)
    const photo = page.getByRole("region", { name: "About the author" }).locator("img")
    expect(
      await photo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0),
    ).toBe(true)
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

  test("the rail lists every section at 1440px", async ({ page }) => {
    await page.goto(POST)
    expect(await sections(page).count()).toBeGreaterThan(1)
    for (const section of await sections(page).all()) await expect(section).toBeVisible()
    await expect(rail(page)).toBeVisible()
    await expectSectionLinks(page, rail(page).getByRole("link"))
  })

  test("the disclosure lists every section at 768px", async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 900 })
    await page.goto(POST)
    await mobileContents(page).locator("summary").click()
    const links = mobileContents(page).getByRole("link")
    await expectSectionLinks(page, links)
    await expect(links.first()).toBeVisible()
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
  const response = await page.goto(path, { waitUntil: "networkidle" })
  expect(response?.status(), path).toBe(200)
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
  test.slow() // Nine pages, each scrolled to its end.
  // Built file names are hashes, so a figure's chunk is known by what it says.
  const code = new Map([[POST, [QUESTION]], ...RELEASE_POSTS.map((p) => [p.path, p.code] as const)])
  const texts = new Map<string, Promise<string>>()
  const textOf = (script: string) => {
    const text = texts.get(script) ?? request.get(script).then((response) => response.text())
    texts.set(script, text)
    return text
  }
  /** Which figures' code `path` loads. */
  const figureCodeOf = async (path: string) => {
    const page = await context.newPage()
    try {
      const scripts = await Promise.all([...(await scriptsOf(page, path))].map(textOf))
      expect(scripts.length, `scripts of ${path}`).toBeGreaterThan(0)
      return [...code.values()].flat().filter((words) => scripts.some((s) => s.includes(words)))
    } finally {
      await page.close()
    }
  }

  // Each post finds its own words, which is what makes their absence elsewhere mean something.
  for (const path of [...code.keys(), "/blog", "/docs/getting-started"]) {
    expect.soft(await figureCodeOf(path), `figure code ${path} loads`).toEqual(code.get(path) ?? [])
  }
})

/** What a figure shows now: the text of each pane a reader can reach. */
const panes = (shown: Locator) => shown.getByRole("group")
const paneText = async (shown: Locator) => (await panes(shown).allInnerTexts()).join("\n")

/** Every figure has its panes, and no pane or recorded value in them is blank. */
async function expectPanes(shown: Locator, count: number) {
  await expect(panes(shown)).toHaveCount(count)
  for (const part of [...(await panes(shown).all()), ...(await panes(shown).locator("dd").all())]) {
    await expect(part).toBeVisible()
    await expect(part).toHaveText(/\S/)
  }
}

/** The figure's one live region, and a check that it is still the same element. */
async function liveRegion(shown: Locator) {
  const status = shown.locator('[role="status"]')
  await expect(status).toHaveCount(1)
  const region = await status.elementHandle()
  return {
    status,
    // A screen reader announces changes to a live region, not a region put in its place.
    expectSame: async () => {
      await expect(status).toHaveCount(1)
      expect(await status.evaluate((now, before) => now === before, region)).toBe(true)
    },
  }
}

async function expectNoOverflow(page: Page, state: string) {
  const violations = await page.evaluate(overflowViolations, {
    scrollRegions: SCROLL_REGIONS,
    allowed: [],
  })
  expect.soft(violations, state).toEqual([])
}

for (const { path, figures } of RELEASE_POSTS) {
  test.describe(path, () => {
    for (const width of [320, 768, 1440]) {
      test(`shows its captioned figures without sideways scroll at ${width}px`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 900 })
        await openPost(page, path)
        await expect(page.locator("figure[data-figure]")).toHaveCount(figures.length)
        for (const { number, panes: count } of figures) {
          await expect(figure(page, number).locator("figcaption")).toHaveText(
            new RegExp(`^Figure ${number}\\.\\s+\\S`),
          )
          await expectPanes(figure(page, number), count)
        }
        await expectNoOverflow(page, `${path} at ${width}px`)
      })
    }

    // The controls are worked at 320px, where a state that is too wide shows up.
    for (const { number, choice, stepper } of figures) {
      if (choice) {
        test(`Figure ${number} answers to clicks and arrow keys`, async ({ page }) => {
          await page.setViewportSize({ width: 320, height: 900 })
          await openPost(page, path)
          const shown = figure(page, number)
          const group = shown.getByRole("radiogroup", { name: choice.question, exact: true })
          const radios = group.getByRole("radio")
          const { status, expectSame } = await liveRegion(shown)
          await expect(radios).toHaveCount(choice.options)
          await expect(group.getByRole("radio", { checked: true })).toHaveText(choice.opening)

          /** Radio `index` is the only one checked, and the only one Tab can reach. */
          const expectChosen = async (index: number) => {
            await expect(radios.nth(index)).toBeChecked()
            await expect(group.getByRole("radio", { checked: true })).toHaveCount(1)
            await expect(group.locator('[role="radio"][tabindex="0"]')).toHaveCount(1)
            await expect(radios.nth(index)).toHaveAttribute("tabindex", "0")
            await expectSame()
          }

          const said: string[] = []
          const showed: string[] = []
          for (let index = 0; index < choice.options; index++) {
            await radios.nth(index).click()
            await expectChosen(index)
            await expect(status).toHaveText(/\S/)
            said.push(await status.innerText())
            showed.push(await paneText(shown))
            await expectNoOverflow(page, `Figure ${number}, choice ${index + 1}`)
          }
          expect(new Set(said).size, "each choice is announced in its own words").toBe(said.length)
          expect(new Set(showed).size, "each choice shows its own panes").toBe(showed.length)

          // The last radio has the focus, so one more step to the right wraps.
          for (const [key, step] of [
            ["ArrowRight", 1],
            ["ArrowLeft", -1],
          ] as const) {
            let index = choice.options - 1
            await radios.nth(index).focus()
            for (let press = 0; press < choice.options; press++) {
              index = (index + step + choice.options) % choice.options
              await page.keyboard.press(key)
              await expect(radios.nth(index)).toBeFocused()
              await expectChosen(index)
              await expect(status).toHaveText(said[index] ?? "")
              expect(await paneText(shown)).toBe(showed[index])
            }
          }

          await page.keyboard.press("Tab")
          await expect(group.locator(":focus")).toHaveCount(0)
          await page.keyboard.press("Shift+Tab")
          await expect(group.getByRole("radio", { checked: true })).toBeFocused()
        })
      }

      if (stepper) {
        const { steps, opening } = stepper

        test(`Figure ${number} steps by keyboard and keeps the focus`, async ({ page }) => {
          await page.setViewportSize({ width: 320, height: 900 })
          await openPost(page, path)
          const shown = figure(page, number)
          const button = (name: string) => shown.getByRole("button", { name, exact: true })
          const { status, expectSame } = await liveRegion(shown)
          const expectStep = async (step: number) => {
            await expect(status).toHaveText(new RegExp(`^Step ${step} of ${steps}: \\S`))
            await expectSame()
          }
          await expectStep(opening)
          const openingPanes = await paneText(shown)

          await button("Start over").focus()
          await page.keyboard.press("Enter")
          await expectStep(1)
          await expect(button("Start over")).toBeDisabled()
          await expect(button("Back")).toBeDisabled()
          // The pressed button is disabled now, so the focus moves on to Next.
          await expect(button("Next")).toBeFocused()

          const said = [await status.innerText()]
          const showed = [await paneText(shown)]
          for (let step = 2; step <= steps; step++) {
            await page.keyboard.press("Enter")
            await expectStep(step)
            said.push(await status.innerText())
            showed.push(await paneText(shown))
            expect(showed.at(-1), `step ${step} changes the panes`).not.toBe(showed.at(-2))
            await expectNoOverflow(page, `Figure ${number}, step ${step}`)
          }
          expect(new Set(said).size, "each step is announced in its own words").toBe(steps)
          expect(showed[opening - 1]).toBe(openingPanes)

          await expect(button("Next")).toBeDisabled()
          await expect(button("Back")).toBeFocused()
          await page.keyboard.press("Enter")
          await expectStep(steps - 1)
          expect(await paneText(shown)).toBe(showed[steps - 2])
        })

        test(`Figure ${number} plays straight to its end under reduced motion`, async ({
          page,
        }) => {
          await page.emulateMedia({ reducedMotion: "reduce" })
          await openPost(page, path)
          const button = (name: string) =>
            figure(page, number).getByRole("button", { name, exact: true })
          await button("Start over").click()
          await button("Play").click()
          await expect(figure(page, number).getByRole("status")).toHaveText(
            new RegExp(`^Step ${steps} of ${steps}: `),
          )
          await expect(button("Play")).toBeDisabled()
          await expect(button("Back")).toBeFocused()
        })
      }
    }

    test.describe("without JavaScript", () => {
      test.use({ javaScriptEnabled: false, viewport: { width: 1440, height: 900 } })

      test("shows each figure's opening state, and the sections in the rail", async ({ page }) => {
        await page.goto(path)
        for (const { number, panes: count, choice, stepper } of figures) {
          const shown = figure(page, number)
          await expectPanes(shown, count)
          await expect(shown.locator("figcaption")).toBeVisible()
          const status = shown.locator('[role="status"]')
          await expect(status).toHaveCount(choice || stepper ? 1 : 0)
          if (choice) {
            await expect(shown.getByRole("radio")).toHaveCount(choice.options)
            await expect(shown.getByRole("radio", { checked: true })).toHaveText(choice.opening)
            await expect(status).toHaveText(/\S/)
          }
          if (stepper) {
            await expect(status).toHaveText(
              new RegExp(`^Step ${stepper.opening} of ${stepper.steps}: \\S`),
            )
          }
        }
        expect(await sections(page).count()).toBeGreaterThan(1)
        await expect(rail(page)).toBeVisible()
        await expectSectionLinks(page, rail(page).getByRole("link"))
      })
    })
  })
}
