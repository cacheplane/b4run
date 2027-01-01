/*
 * Records what the App Router post's figures show, from this workspace's packages.
 *
 *   pnpm --dir apps/web exec tsx app/components/blog/figures/app-router/capture.mts
 *
 * Builds the post's support route one file at a time, asks it the same question
 * at each stage with a scripted model, and keeps the request the model was sent.
 * Then it records one delegation to the research subagent. No provider is called.
 */
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import * as testing from "@b4run/testing"
import { shownIn } from "./derive"
import { observe, STAGES, writeRoute } from "./observe"

const CAPTURE = fileURLToPath(new URL("./capture.json", import.meta.url))
const SHOWN = fileURLToPath(new URL("./shown.json", import.meta.url))
const WEB_ROOT = fileURLToPath(new URL("../../../../../", import.meta.url))
const REPO_ROOT = join(WEB_ROOT, "../..")

// The recorded run must not be able to reach a provider.
delete process.env.OPENAI_API_KEY
delete process.env.OPENAI_BASE_URL

const { version } = JSON.parse(
  readFileSync(join(REPO_ROOT, "packages/core/package.json"), "utf8"),
) as { version: string }

const apps: string[] = []
const newApp = () => {
  // Inside the web app's node_modules, so the route's imports find the workspace packages.
  const app = mkdtempSync(join(WEB_ROOT, "node_modules/.b4-blog-app-router-"))
  apps.push(app)
  return app
}

try {
  const observed = await observe(testing, newApp)

  // The post's code type-checks.
  const typed = newApp()
  writeRoute(
    typed,
    STAGES.flatMap(({ adds }) => adds),
  )
  const compilerOptions = {
    module: "NodeNext",
    target: "ES2023",
    strict: true,
    exactOptionalPropertyTypes: true,
    skipLibCheck: true,
    noEmit: true,
    types: [],
  }
  writeFileSync(join(typed, "tsconfig.json"), JSON.stringify({ compilerOptions, include: ["src"] }))
  execFileSync("pnpm", ["exec", "tsc", "-p", typed], { cwd: WEB_ROOT, stdio: "inherit" })

  const recording = { version, files: STAGES, ...observed }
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
