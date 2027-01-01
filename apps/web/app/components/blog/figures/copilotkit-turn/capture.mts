/*
 * Records what the CopilotKit post's figures show, from this workspace's packages.
 *
 *   pnpm --dir apps/web exec tsx app/components/blog/figures/copilotkit-turn/capture.mts
 *
 * Runs the post's agent on its real server with a scripted model, keeps the
 * AG-UI events, and draws them in CopilotKit's own chat with each of B4.run's
 * slots left out in turn. It draws them with the CopilotKit the post names, then
 * with a newer one, both from npm. No provider is called.
 */
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import * as testing from "@b4run/testing"
import { drawChats, observeRun, QUESTION } from "./observe"

/** The version the post names. It gives each call its own card; 1.80.0 and later share one. */
const COPILOTKIT = "1.77.1"
const NEWER_COPILOTKIT = "1.93.2"
const WEB_ROOT = fileURLToPath(new URL("../../../../../", import.meta.url))
const REPO_ROOT = join(WEB_ROOT, "../..")
const CAPTURE = fileURLToPath(new URL("./capture.json", import.meta.url))
const SHOWN = fileURLToPath(new URL("./shown.json", import.meta.url))

const { version } = JSON.parse(
  readFileSync(join(REPO_ROOT, "packages/core/package.json"), "utf8"),
) as { version: string }

// Inside the web app's node_modules, so the route's imports find the workspace packages.
const app = mkdtempSync(join(WEB_ROOT, "node_modules/.b4-blog-copilotkit-turn-"))
const installs: string[] = []
/** What <CopilotChat> draws for these events with one CopilotKit from npm. */
function drawWith(copilotkit: string, events: Parameters<typeof drawChats>[0]) {
  const folder = mkdtempSync(join(tmpdir(), "b4-blog-copilotkit-"))
  installs.push(folder)
  writeFileSync(join(folder, "package.json"), JSON.stringify({ private: true, type: "module" }))
  execFileSync(
    "npm",
    [
      "install",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      `@copilotkit/react-core@${copilotkit}`,
      `@b4run/ag-ui@${version}`,
      "@ag-ui/client@1.0.2",
      "react@19.2.8",
      "react-dom@19.2.8",
      "rxjs@7.8.1",
      "jsdom@30.0.1",
    ],
    { cwd: folder, stdio: "inherit" },
  )
  return drawChats(events, folder)
}
try {
  const events = await observeRun(testing, app)
  const drawn = drawWith(COPILOTKIT, events)
  const drawnNewer = drawWith(NEWER_COPILOTKIT, events)

  writeFileSync(CAPTURE, JSON.stringify({ version, question: QUESTION, events, drawn, drawnNewer }))
  // The chats the figures draw. The events stay in capture.json.
  const { messages, merged, chats } = drawn
  const { stockWithToolCards, all, transformMessages, assistantMessage, reasoningMessage } = chats
  writeFileSync(
    SHOWN,
    JSON.stringify({
      question: QUESTION,
      messages,
      merged,
      stock: stockWithToolCards,
      without: { none: all, transformMessages, assistantMessage, reasoningMessage },
    }),
  )
  execFileSync(
    "pnpm",
    [
      "exec",
      "biome",
      "format",
      "--write",
      "--config-path",
      "packages/config-biome/biome.json",
      CAPTURE,
      SHOWN,
    ],
    { cwd: REPO_ROOT, stdio: "inherit" },
  )
} finally {
  rmSync(app, { recursive: true, force: true })
  for (const folder of installs) rmSync(folder, { recursive: true, force: true })
}
