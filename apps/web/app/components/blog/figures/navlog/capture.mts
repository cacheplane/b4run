/*
 * Records what the figures in "How we built navlog" show.
 *
 *   pnpm --dir apps/web exec tsx app/components/blog/figures/navlog/capture.mts
 *
 * Runs observe.ts on examples/navlog through this workspace's built packages. A
 * local mock stands in for the model and weather.ts for the weather service, so
 * no provider and no live forecast is reached. scenario.test.ts runs it again
 * and compares.
 */
import { execFileSync } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import * as testing from "@b4run/testing"
import { observe } from "./observe"
import { toShown } from "./to-shown"

const CAPTURE = fileURLToPath(new URL("./capture.json", import.meta.url))
const SHOWN = fileURLToPath(new URL("./shown.json", import.meta.url))
const WEB_ROOT = fileURLToPath(new URL("../../../../../", import.meta.url))
const REPO_ROOT = join(WEB_ROOT, "../..")

// The recorded run must not be able to reach a provider.
delete process.env.OPENAI_API_KEY
delete process.env.OPENAI_BASE_URL

const versionOf = (name: string) =>
  (
    JSON.parse(readFileSync(join(REPO_ROOT, "packages", name, "package.json"), "utf8")) as {
      version: string
    }
  ).version
const packages = {
  "@b4run/cli": versionOf("cli"),
  "@b4run/core": versionOf("core"),
  "@b4run/langchain": versionOf("langchain"),
  "@b4run/sdk": versionOf("sdk"),
  "@b4run/testing": versionOf("testing"),
}

const recorded = await observe(testing, WEB_ROOT)
writeFileSync(CAPTURE, JSON.stringify({ packages, ...recorded }))
writeFileSync(SHOWN, JSON.stringify(toShown(recorded)))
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
