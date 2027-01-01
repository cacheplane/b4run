/*
 * Records what the figures in "Why we built B4.run" show.
 *
 *   pnpm --dir apps/web exec tsx app/components/blog/figures/why-we-built-b4/capture.mts
 *
 * Runs observe.ts through this workspace's built packages, with a local mock in
 * place of the model. No provider is called. scenario.test.ts runs it again and
 * compares.
 */
import { execFileSync } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import * as testing from "@b4run/testing"
import { observe } from "./observe"

const CAPTURE = fileURLToPath(new URL("./capture.json", import.meta.url))
const WEB_ROOT = fileURLToPath(new URL("../../../../../", import.meta.url))
const REPO_ROOT = join(WEB_ROOT, "../..")

// The recorded run must not be able to reach a provider.
delete process.env.OPENAI_API_KEY
delete process.env.OPENAI_BASE_URL

const versionOf = (folder: string) =>
  (JSON.parse(readFileSync(join(folder, "package.json"), "utf8")) as { version: string }).version
const langchain = join(REPO_ROOT, "packages/langchain/node_modules")
const packages = {
  "@b4run/cli": versionOf(join(REPO_ROOT, "packages/cli")),
  "@b4run/sdk": versionOf(join(REPO_ROOT, "packages/sdk")),
  langchain: versionOf(join(langchain, "langchain")),
  "@langchain/langgraph": versionOf(join(langchain, "@langchain/langgraph")),
  typescript: versionOf(join(WEB_ROOT, "node_modules/typescript")),
}

writeFileSync(CAPTURE, JSON.stringify({ packages, ...(await observe(testing, WEB_ROOT)) }))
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
  ],
  { cwd: REPO_ROOT, stdio: "inherit" },
)
