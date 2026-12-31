import { expect, test } from "@playwright/test"

test("read a signature, follow its type and return to the guide", async ({ page }) => {
  await page.goto("/docs/agents")
  await page.locator('article a[href="/docs/api/sdk/agent"]').first().click()
  await expect(page.locator("article h1")).toHaveText("agent")
  await page.locator('article pre a[href="/docs/api/sdk/AgentConfig"]').first().click()
  await expect(page.locator("article h1")).toHaveText("AgentConfig")
  await expect(page.locator("[data-api-tree] [aria-current=page]")).toContainText("AgentConfig")
  await page.locator('article a[href="/docs/agents"]').last().click()
  await expect(page).toHaveURL(/\/docs\/agents$/)
})

for (const width of [320, 390, 1366]) {
  test(`find a symbol by import path at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 })
    await page.goto("/docs/api")
    const search = page.getByRole("searchbox", { name: "Search API" })
    await search.fill("no matches here")
    await expect(page.locator("[data-api-browser] [role=status]")).toHaveText("0 symbols")
    await page.getByRole("button", { name: "Reset", exact: true }).click()
    await expect(search).toBeFocused()
    await page.getByRole("button", { name: "Filters", exact: true }).click()
    await page.getByLabel("Kind", { exact: true }).selectOption("Function")
    await search.fill("@B4RUN/SDK agent")
    await page.locator('[data-api-browser] a[href="/docs/api/sdk/agent"]').click()
    await expect(page.locator("article h1")).toHaveText("agent")
    await expect(page.locator("article [data-code-copy]").first()).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    if (width < 1024) {
      await page.getByRole("button", { name: "Open menu" }).click()
      await expect(page.locator("dialog[open] [data-api-tree] [aria-current=page]")).toContainText(
        "agent",
      )
    }
  })
}

test.describe("No JavaScript", () => {
  test.use({ javaScriptEnabled: false })
  test("ordinary links and legacy anchors work without JavaScript", async ({ page }) => {
    await page.goto("/docs/api#b4runsdk")
    await expect(page.locator("details[data-legacy-api] #b4runsdk")).toBeVisible()
    await page.goto("/docs/api/sdk#agent-and-agentconfig")
    await expect(page.locator("#agent-and-agentconfig")).toHaveCount(1)
    await expect(page.locator('article a[href="/docs/api/sdk/agent"]').first()).toHaveCount(1)
    await page.goto("/docs/api/sdk/agent")
    await expect(
      page.locator('article pre a[href="/docs/api/sdk/AgentConfig"]').first(),
    ).toBeVisible()
    expect((await page.goto("/docs/api/sdk/does-not-exist"))?.status()).toBe(404)
  })
})
