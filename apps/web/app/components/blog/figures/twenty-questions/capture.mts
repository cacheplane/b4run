/*
 * Records what the 20 questions post's figures show, from this workspace's packages.
 *
 *   pnpm --dir apps/web exec tsx app/components/blog/figures/twenty-questions/capture.mts
 *
 * Runs one small orders agent on two models, with a large tool result inline and
 * offloaded, and through a provider that answers 500. The provider is always a
 * local mock, and the retries wait in real time, so this takes about 20 seconds.
 */
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import * as testing from "@b4run/testing"
import { shownIn } from "./derive"
import { observe, writeApp } from "./observe"

const CAPTURE = fileURLToPath(new URL("./capture.json", import.meta.url))
const SHOWN = fileURLToPath(new URL("./shown.json", import.meta.url))
const WEB_ROOT = fileURLToPath(new URL("../../../../../", import.meta.url))
const REPO_ROOT = join(WEB_ROOT, "../..")

// The recorded runs must not be able to reach a provider.
delete process.env.OPENAI_API_KEY
delete process.env.OPENAI_BASE_URL

const { version } = JSON.parse(
  readFileSync(join(REPO_ROOT, "packages/core/package.json"), "utf8"),
) as { version: string }

const apps: string[] = []
const newApp = () => {
  // Inside the web app's node_modules, so the app's imports find the workspace packages.
  const app = mkdtempSync(join(WEB_ROOT, "node_modules/.b4-blog-twenty-questions-"))
  apps.push(app)
  return app
}

try {
  const recording = { version, ...(await observe(testing, newApp)) }

  // The app type-checks, with every option a figure names.
  const typed = newApp()
  writeApp(typed, { maxAttempts: 3, noOffloadTools: ["listOrders"] })
  const compilerOptions = {
    module: "NodeNext",
    target: "ES2023",
    strict: true,
    exactOptionalPropertyTypes: true,
    skipLibCheck: true,
    noEmit: true,
    types: [],
  }
  writeFileSync(
    join(typed, "tsconfig.json"),
    JSON.stringify({ compilerOptions, include: ["src", "b4.config.ts"] }),
  )
  execFileSync("pnpm", ["exec", "tsc", "-p", typed], { cwd: WEB_ROOT, stdio: "inherit" })

  writeFileSync(CAPTURE, JSON.stringify(recording))
  writeFileSync(SHOWN, JSON.stringify(shownIn(recording)))
  const biome = ["exec", "biome", "format", "--write", "--config-path"]
  execFileSync("pnpm", [...biome, "packages/config-biome/biome.json", CAPTURE, SHOWN], {
    cwd: REPO_ROOT,
    stdio: "inherit",
  })
} finally {
  for (const app of apps) rmSync(app, { recursive: true, force: true })
}
