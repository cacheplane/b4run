/*
 * Records what the code-fixing post's figures show.
 *
 *   pnpm --dir apps/web exec tsx app/components/blog/figures/code-fixer/capture.mts
 *
 * Installs the sample's own lockfile in a temporary folder, runs four versions
 * of its src/cli.ts through the sample's two test suites on this machine, and
 * then calls the example's review code with an in-memory workspace. It needs no
 * container and no model. Build the workspace packages first.
 */
import { execFileSync } from "node:child_process"
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { observe } from "./observe"

const CAPTURE = fileURLToPath(new URL("./capture.json", import.meta.url))
const REPO_ROOT = fileURLToPath(new URL("../../../../../../../", import.meta.url))
const SERVER = join(REPO_ROOT, "examples/code-fixer/server")

const folder = mkdtempSync(join(tmpdir(), "b4-blog-capture-"))
try {
  for (const file of ["package.json", "package-lock.json"])
    cpSync(join(SERVER, "sample/project", file), join(folder, file))
  execFileSync("npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund"], {
    cwd: folder,
    stdio: "inherit",
  })
  const { version } = JSON.parse(
    readFileSync(join(REPO_ROOT, "packages/core/package.json"), "utf8"),
  ) as { version: string }
  const observed = await observe(SERVER, join(folder, "node_modules"))
  writeFileSync(CAPTURE, JSON.stringify({ version, ...observed }))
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
} finally {
  rmSync(folder, { recursive: true, force: true })
}
