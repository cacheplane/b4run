// Measures the JavaScript and CSS a page loads: a manual check for blog work,
// not a CI gate. Serve a production build first; a dev server sends far more.
//
//   pnpm --filter @b4run/web build
//   pnpm --dir apps/web exec next start -p 3100
//   node apps/web/scripts/measure-blog-weight.mjs http://localhost:3100 /blog /docs/getting-started
//
// Each path opens in a new browser context, so with a cold cache, and is
// scrolled to its end so that anything loaded on the way counts. Sizes are bytes
// on the wire (compressed bodies plus headers); 1 kB is 1000 bytes. "requests"
// counts the JavaScript and CSS responses.
import { chromium } from "@playwright/test"

const [baseUrl, ...paths] = process.argv.slice(2)
if (!baseUrl || paths.length === 0) {
  console.error("Usage: node apps/web/scripts/measure-blog-weight.mjs <baseUrl> <path...>")
  process.exit(1)
}

const kind = (response) => {
  const type = response.headers()["content-type"] ?? ""
  if (/javascript/.test(type)) return "js"
  if (/^text\/css/.test(type)) return "css"
  return undefined
}

async function measure(browser, path) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  try {
    const page = await context.newPage()
    const requests = []
    page.on("requestfinished", (request) => requests.push(request))
    const response = await page.goto(new URL(path, baseUrl).href, { waitUntil: "networkidle" })
    if (!response?.ok()) throw new Error(`${path} answered ${response?.status()}`)
    await page.evaluate(async () => {
      for (let y = 0; y < document.documentElement.scrollHeight; y += window.innerHeight) {
        window.scrollTo({ top: y, behavior: "instant" })
        await new Promise((done) => setTimeout(done, 100))
      }
    })
    // Lets the last scroll's requests start; "networkidle" does not wait again.
    await page.waitForTimeout(1500)

    const total = { js: 0, css: 0, requests: 0 }
    for (const request of requests) {
      const type = kind(await request.response())
      if (!type) continue
      const { responseBodySize, responseHeadersSize } = await request.sizes()
      total[type] += responseBodySize + responseHeadersSize
      total.requests += 1
    }
    return total
  } finally {
    await context.close()
  }
}

const kB = (bytes) => (bytes / 1000).toFixed(1)

const browser = await chromium.launch()
try {
  const rows = [["path", "JS kB", "CSS kB", "requests"]]
  for (const path of paths) {
    const { js, css, requests } = await measure(browser, path)
    rows.push([path, kB(js), kB(css), String(requests)])
  }
  const widths = rows[0].map((_, column) => Math.max(...rows.map((row) => row[column].length)))
  for (const [path, ...numbers] of rows) {
    const cells = numbers.map((cell, index) => cell.padStart(widths[index + 1]))
    console.log([path.padEnd(widths[0]), ...cells].join("  "))
  }
} finally {
  await browser.close()
}
