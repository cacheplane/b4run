// Keep CI on the CLI package's own Vitest configuration. A successful Vitest
// exit alone also permits an entire gated suite to have been skipped.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"

// Minimum collected cases, including the ordinary cases in mixed suites.
const suites = new Map([
  ["protocol-native-permission-storage.test.ts", 1],
  ["protocol-native-queue.test.ts", 9],
  ["protocol-permissions-postgres.test.ts", 1],
  ["protocol-websocket.test.ts", 8],
  ["protocol-owner-loss.test.ts", 5],
  ["protocol-quotas.test.ts", 13],
  ["protocol-retention.test.ts", 2],
  ["protocol-temporary-retention.test.ts", 4],
  ["protocol-webhooks.test.ts", 6],
])
const dir = mkdtempSync(join(tmpdir(), "protocol-pg-"))
try {
  const report = join(dir, "results.json")
  execFileSync(
    "pnpm",
    [
      "--filter",
      "@b4run/cli",
      "test",
      ...suites.keys(),
      "--no-file-parallelism",
      "--reporter=default",
      "--reporter=json",
      `--outputFile.json=${report}`,
    ],
    {
      stdio: "inherit",
      env: { ...process.env, B4_TEST_PGSTORAGE: "1", B4_ADMISSION_POSTGRES: "1" },
    },
  )
  const { testResults } = JSON.parse(readFileSync(report, "utf8"))
  for (const [file, minimum] of suites) {
    const results = testResults.find((suite) => basename(suite.name) === file)?.assertionResults
    assert(results?.length >= minimum, `Expected at least ${minimum} cases in ${file}`)
    for (const test of results) assert.equal(test.status, "passed", `${file}: ${test.fullName}`)
    console.log(`${file}: ${results.length} passed, zero skipped`)
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}
