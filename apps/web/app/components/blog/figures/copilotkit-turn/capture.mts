/*
 * Records what the CopilotKit post's figures show, from this workspace's packages.
 *
 *   pnpm --dir apps/web exec tsx app/components/blog/figures/copilotkit-turn/capture.mts
 *
 * Runs the post's agent on its real server with a scripted model, keeps the
 * AG-UI events, and draws them in CopilotKit's own chat with each of B4.run's
 * slots left out in turn. Then it draws them once more with a newer CopilotKit
 * from npm. No provider is called.
 */
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import * as testing from "@b4run/testing"
import { drawChats, observeRun, QUESTION } from "./observe"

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
const newer = mkdtempSync(join(tmpdir(), "b4-blog-copilotkit-"))
try {
  const events = await observeRun(testing, app)
  const drawn = drawChats(events)

  writeFileSync(join(newer, "package.json"), JSON.stringify({ private: true, type: "module" }))
  execFileSync(
    "npm",
    [
      "install",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      `@copilotkit/react-core@${NEWER_COPILOTKIT}`,
      `@b4run/ag-ui@${version}`,
      "@ag-ui/client@1.0.2",
      "react@19.2.8",
      "react-dom@19.2.8",
      "rxjs@7.8.1",
      "jsdom@30.0.1",
    ],
    { cwd: newer, stdio: "inherit" },
  )
  const drawnNewer = drawChats(events, newer)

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
  rmSync(newer, { recursive: true, force: true })
}
