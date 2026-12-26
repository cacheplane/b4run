import { spawnSync } from "node:child_process"
import { availableParallelism } from "node:os"
import { dirname, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const rootDir = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(rootDir, "..")

export function runTests({
  args = process.argv.slice(2),
  spawnSyncImpl = spawnSync,
  ci = Boolean(process.env.CI),
  parallelism = availableParallelism(),
} = {}) {
  const forwardedArgs = args.filter((arg, index) => !(index === 0 && arg === "--"))
  // Changing only worker count still selects the entire suite. Decide this
  // before adding local defaults so the Node safety lanes always run too.
  const fullSuite =
    forwardedArgs.length === 0 ||
    (forwardedArgs.length === 1 && forwardedArgs[0] === "--no-file-parallelism") ||
    /^--(?:maxWorkers|max-workers)[= ]\d+%?$/u.test(forwardedArgs.join(" "))

  // Vitest normally starts one fewer worker than available CPUs in run mode.
  // Leave small hosts, CI and explicit Vitest arguments alone.
  if (!ci && parallelism > 5 && forwardedArgs.length === 0) {
    forwardedArgs.push("--maxWorkers=4")
  }
  const commands = [
    ["pnpm", ["exec", "vitest", "--run", "--config", "vitest.workspace.ts", ...forwardedArgs]],
    ...(fullSuite
      ? [
          ["pnpm", ["test:test-runner"]],
          ["pnpm", ["test:brand-demo"]],
          ["pnpm", ["test:brand-demo-rag"]],
        ]
      : []),
  ]
  let firstFailure
  for (const [command, commandArgs] of commands) {
    const result = spawnSyncImpl(command, commandArgs, {
      cwd: repoRoot,
      env: { ...process.env, B4_TELEMETRY_DISABLED: "1" },
      shell: process.platform === "win32",
      stdio: "inherit",
    })
    if (result.error) throw result.error
    if (result.signal) return result
    if ((result.status ?? 1) !== 0 && firstFailure === undefined) {
      firstFailure = result
    }
  }
  return firstFailure ?? { status: 0, signal: null }
}

function isMainModule() {
  return (
    process.argv[1] !== undefined &&
    pathToFileURL(resolve(process.argv[1])).href === import.meta.url
  )
}

if (isMainModule()) {
  const result = runTests()
  if (result.signal) process.kill(process.pid, result.signal)
  else process.exit(result.status ?? 1)
}
