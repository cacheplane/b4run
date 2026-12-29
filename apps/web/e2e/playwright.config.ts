import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { defineConfig, devices } from "@playwright/test"

/*
 * Layout tests for the built site.
 *
 *   pnpm --filter @b4run/web build
 *   pnpm --dir apps/web test:browser
 *
 * The suite serves the existing production build with `next start`; it never
 * builds, so a stale `.next` gives stale results. WebKit is opt-in because it
 * is a separate download: B4_WEB_WEBKIT=1 pnpm --dir apps/web test:browser
 */

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..")

if (!existsSync(resolve(webRoot, ".next/BUILD_ID"))) {
  throw new Error("No production build. Run `pnpm --filter @b4run/web build` first.")
}

// The config is evaluated again in every worker. The first evaluation picks a
// free port and leaves it in the environment the workers inherit.
process.env.B4_WEB_BROWSER_PORT ??= execFileSync(
  process.execPath,
  [
    "-e",
    'const s = require("node:net").createServer().listen(0, "127.0.0.1", () => { process.stdout.write(String(s.address().port)); s.close() })',
  ],
  { encoding: "utf8" },
)
const port = process.env.B4_WEB_BROWSER_PORT
const baseURL = `http://127.0.0.1:${port}`

export default defineConfig({
  testDir: ".",
  outputDir: resolve(webRoot, "test-results"),
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  // A layout either holds or it does not: a retry would only hide a race.
  retries: 0,
  workers: process.env.CI ? 2 : 4,
  reporter: "line",
  timeout: 60_000,
  use: {
    baseURL,
    headless: true,
    navigationTimeout: 30_000,
    screenshot: "off",
    trace: "off",
    video: "off",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    ...(process.env.B4_WEB_WEBKIT === "1"
      ? [{ name: "webkit", use: { ...devices["Desktop Safari"] } }]
      : []),
  ],
  webServer: {
    // Next's own entry point, so stopping the suite stops the server.
    command: `"${process.execPath}" node_modules/next/dist/bin/next start -H 127.0.0.1 -p ${port}`,
    cwd: webRoot,
    url: `${baseURL}/privacy`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
})
