import { execFileSync, spawnSync } from "node:child_process"
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import type { B4ToolContext } from "@b4run/sdk"

/*
 * Runs the code-fixer example's own sample, checks and review code. capture.mts
 * records the result and scenario.test.ts runs it again, so the post fails when
 * the example moves. Nothing here starts a container: the checks run on this
 * machine, those results are recorded as the verifier's, and no case lets the
 * export tool get as far as its own verification.
 */

const SOURCE = "src/cli.ts"
const TEST = "test/cli.test.ts"

/** The parts of the example this file calls, loaded from its source. */
interface Example {
  readonly renderReviewDiff: (
    before: Record<string, string>,
    changes: Record<string, string>,
  ) => string
  readonly candidateDigest: (candidate: Omit<Candidate, "receiptDigest">) => string
  readonly inspectCandidate: (
    ctx: B4ToolContext,
  ) => Promise<{ candidate: Candidate; baseline: Record<string, string> }>
  readonly summarizeChanges: (
    before: Record<string, string>,
    changes: Record<string, string>,
  ) => unknown[]
  readonly recordVerified: (bundle: object) => Promise<void>
  readonly describeBundle: (digest: string) => string
  readonly approvedBundle: (digest: string, current: Candidate) => Promise<{ candidate: Candidate }>
  readonly exportForReview: (input: { digest: string }, ctx: B4ToolContext) => Promise<unknown>
}
interface Candidate {
  readonly version: 1
  readonly workspaceId: string
  readonly sourceDigest: string
  readonly changes: Record<string, string>
  readonly receiptDigest: string
}
interface Suite {
  readonly file: string
  readonly assertions: readonly string[]
}

// By path, so the site's own type check doesn't take in the example.
async function loadExample(server: string): Promise<Example> {
  const load = (path: string) =>
    import(/* @vite-ignore */ pathToFileURL(join(server, "src", path)).href)
  const [patch, candidate, inspect, bundle, tool] = await Promise.all([
    load("review/patch.ts"),
    load("review/candidate.ts"),
    load("review/inspect.ts"),
    load("review/bundle.ts"),
    load("app/fix/tools/exportForReview.ts"),
  ])
  return { ...patch, ...candidate, ...inspect, ...bundle, exportForReview: tool.default }
}

/** Replaces `from`, which has to be there exactly once. */
function edit(source: string, from: string, to: string) {
  const [before, after, ...more] = source.split(from)
  if (before === undefined || after === undefined || more.length > 0)
    throw new Error(`The sample does not have ${from} once`)
  return before + to + after
}

/** The sample's src/cli.ts as it ships, and with each of three fixes. */
function fixes(server: string) {
  const unchanged = readFileSync(join(server, "sample/project", SOURCE), "utf8")
  const cwdOption = `  .option("--cwd <path>", "App directory")\n`
  const declared = edit(
    edit(
      edit(unchanged, cwdOption, `${cwdOption}  .option("--dry-run", "Change nothing")\n`),
      "options: { cwd?: string }",
      "options: { cwd?: string; dryRun?: boolean }",
    ),
    "runMemoryCommand(subcommand, args, options)",
    `runMemoryCommand(subcommand, options.dryRun ? [...args, "--dry-run"] : args, options)`,
  )
  const folder = mkdtempSync(join(tmpdir(), "b4-blog-fixer-patch-"))
  try {
    cpSync(join(server, "sample/project/src"), join(folder, "src"), { recursive: true })
    execFileSync("git", ["apply", join(server, "sample/reference.patch")], { cwd: folder })
    return {
      unchanged,
      declared,
      allowed: edit(unchanged, cwdOption, `${cwdOption}  .allowUnknownOption(true)\n`),
      reference: readFileSync(join(folder, SOURCE), "utf8"),
    }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

// One line per test, from Node's own test events.
const REPORTER = `export default async function* (events) {
  for await (const { type, data } of events)
    if (type === "test:pass" || type === "test:fail")
      yield JSON.stringify({
        name: data.name,
        passed: type === "test:pass" && !data.skip && !data.todo,
        error: data.details?.error?.cause?.message ?? data.details?.error?.message,
      }) + "\\n"
}
`

/** One version of the sample in a fresh folder, through both suites and one more command. */
function check(server: string, nodeModules: string, source: string) {
  const suites = JSON.parse(readFileSync(join(server, "sample/checks.json"), "utf8")) as {
    visible: Suite
    independent: Suite
  }
  const folder = mkdtempSync(join(tmpdir(), "b4-blog-fixer-checks-"))
  try {
    cpSync(join(server, "sample/project"), folder, { recursive: true })
    symlinkSync(nodeModules, join(folder, "node_modules"), "dir")
    writeFileSync(join(folder, SOURCE), source)
    writeFileSync(join(folder, "reporter.mjs"), REPORTER)
    const env: NodeJS.ProcessEnv = { ...process.env }
    delete env.NODE_OPTIONS
    delete env.NODE_TEST_CONTEXT
    const node = (...args: string[]) =>
      spawnSync(process.execPath, ["--import", "tsx", ...args], {
        cwd: folder,
        encoding: "utf8",
        env,
      })
    const run = ({ file, assertions }: Suite) => {
      const { stdout, stderr } = node("--test", "--test-reporter=./reporter.mjs", file)
      const tests = stdout
        .trim()
        .split("\n")
        .map((line) => {
          const { name, passed, error } = JSON.parse(line) as {
            name: string
            passed: boolean
            error?: string
          }
          return { name, passed, ...(error ? { error: error.split("\n")[0] ?? "" } : {}) }
        })
      if (JSON.stringify(tests.map(({ name }) => name)) !== JSON.stringify(assertions))
        throw new Error(`${file} did not run its named tests: ${stdout}${stderr}`)
      return tests
    }
    const visible = run(suites.visible)
    // As in the verifier, the independent checks arrive after the visible test has run.
    cpSync(join(server, "sample/checks"), join(folder, "checks"), { recursive: true })
    const independent = run(suites.independent)
    const command = ["memory", "consolidate", "--cwd", "/workspace/app", "--dry-run"]
    const untested = node(SOURCE, ...command)
    return {
      visible,
      independent,
      untested: {
        command: command.join(" "),
        status: untested.status,
        output:
          untested.status === 0
            ? untested.stdout.trim()
            : (untested.stderr.match(/^error: .*$/im)?.[0] ?? untested.stderr),
      },
    }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

/** An in-memory workspace, as the example's candidate-snapshot test makes one. */
function workspace(server: string) {
  const { allowedSourcePaths, immutablePaths, id } = JSON.parse(
    readFileSync(join(server, "sample/manifest.json"), "utf8"),
  ) as { allowedSourcePaths: string[]; immutablePaths: string[]; id: string }
  const initial: Record<string, string> = {
    "TASK.md": readFileSync(join(server, "sample/task.md"), "utf8"),
    ".gitignore": "node_modules/\n",
    "project.json": JSON.stringify({ id }),
  }
  for (const path of [...allowedSourcePaths, ...immutablePaths])
    initial[path] = readFileSync(join(server, "sample/project", path), "utf8")
  const current = { ...initial }
  const target = `/opt/fixtures/${id}/node_modules`
  const ctx: B4ToolContext = {
    signal: new AbortController().signal,
    workspace: {
      id: "blog-recording",
      sourceDigest: "blog-recording",
      environment: {
        binding: { provider: "memory", scope: "blog", account: "local" },
        identity: "none",
      },
      readInitialFile: async (path) => Buffer.from(initial[path] ?? ""),
    },
    fs: {
      readFile: async (path) => current[path] ?? "",
      readBinaryFile: async (path) => Buffer.from(current[path] ?? ""),
      writeFile: async () => {
        throw new Error("not used")
      },
      listDir: async (path = "") => {
        const prefix = path && path !== "." ? `${path}/` : ""
        const names = [...Object.keys(current), "node_modules"]
          .filter((entry) => entry.startsWith(prefix))
          .map((entry) => entry.slice(prefix.length).split("/")[0] ?? "")
        return [...new Set(names)]
      },
      stat: async (path) => {
        if (path === "node_modules") return { kind: "symlink", size: 0, executable: false, target }
        const text = current[path]
        return text === undefined
          ? { kind: "directory", size: 0, executable: false }
          : { kind: "file", size: Buffer.byteLength(text), executable: false }
      },
    },
  }
  return { ctx, current }
}

interface Fix {
  readonly source: string
  /** Whether every test in both recorded suites passed. */
  readonly passed: boolean
}

/** Records a verified fix, changes one thing, and then calls the export tool. */
async function review(example: Example, server: string, reviewed: Fix, other: Fix) {
  const refusal = async (ctx: B4ToolContext, digest: string) => {
    // No container tool can be found from here, even if the example stops refusing.
    const path = process.env.PATH
    process.env.PATH = ""
    try {
      await example.exportForReview({ digest }, ctx)
    } catch (error) {
      return (error as Error).message
    } finally {
      process.env.PATH = path
    }
    throw new Error("The export was not refused")
  }
  const start = async () => {
    const { ctx, current } = workspace(server)
    // What prepareReview records after its verifier passes.
    const verify = async ({ source, passed }: Fix) => {
      current[SOURCE] = source
      const { candidate, baseline } = await example.inspectCandidate(ctx)
      await example.recordVerified({
        task: "cli-flags",
        candidate,
        files: example.summarizeChanges(baseline, candidate.changes),
        diff: example.renderReviewDiff(baseline, candidate.changes),
        verification: { passed },
      })
      return candidate
    }
    return { ctx, current, verify, candidate: await verify(reviewed) }
  }
  const found = async (ctx: B4ToolContext) =>
    (await example.inspectCandidate(ctx)).candidate.receiptDigest

  // One workspace id throughout, so the cases run one after another.
  const same = await start()
  const { candidate } = await example.approvedBundle(
    same.candidate.receiptDigest,
    (await example.inspectCandidate(same.ctx)).candidate,
  )
  // Read now, as the request would be: a later case replaces this fix.
  const request = example.describeBundle(same.candidate.receiptDigest)
  const edited = await start()
  edited.current[SOURCE] = other.source
  const unrecorded = await found(edited.ctx)
  const workspaceCase = {
    found: unrecorded,
    error: await refusal(edited.ctx, edited.candidate.receiptDigest),
    // The model names the new code's digest, which no verifier recorded.
    unrecordedRequest: example.describeBundle(unrecorded),
    unrecordedError: await refusal(edited.ctx, unrecorded),
  }
  const tested = await start()
  const assertion = "  assert.equal(result.status, 0, result.stderr)\n"
  tested.current[TEST] = edit(tested.current[TEST] ?? "", assertion, "")
  const testError = await refusal(tested.ctx, tested.candidate.receiptDigest)
  const replaced = await start()
  const later = await replaced.verify(other)

  return {
    reviewed: same.candidate.receiptDigest,
    request,
    nothing: { found: candidate.receiptDigest },
    workspace: workspaceCase,
    candidate: {
      found: later.receiptDigest,
      error: await refusal(replaced.ctx, replaced.candidate.receiptDigest),
      request: example.describeBundle(later.receiptDigest),
    },
    test: { removed: assertion.trim(), error: testError },
  }
}

/** A copy of the example, so its verification records stay out of the checkout. */
async function reviewInCopy(server: string, reviewed: Fix, other: Fix) {
  const copy = mkdtempSync(join(tmpdir(), "b4-blog-fixer-review-"))
  try {
    for (const path of ["package.json", "Dockerfile", ".dockerignore", "src", "sample"])
      cpSync(join(server, path), join(copy, path), { recursive: true })
    symlinkSync(join(server, "node_modules"), join(copy, "node_modules"), "dir")
    return await review(await loadExample(copy), copy, reviewed, other)
  } finally {
    rmSync(copy, { recursive: true, force: true })
  }
}

export async function observe(server: string, nodeModules: string) {
  const example = await loadExample(server)
  const sources = fixes(server)
  const record = (source: string) => ({
    diff:
      source === sources.unchanged
        ? ""
        : example.renderReviewDiff({ [SOURCE]: sources.unchanged }, { [SOURCE]: source }),
    ...check(server, nodeModules, source),
  })
  const recorded = {
    unchanged: record(sources.unchanged),
    declared: record(sources.declared),
    allowed: record(sources.allowed),
    reference: record(sources.reference),
  }
  const fix = (id: "allowed" | "reference"): Fix => ({
    source: sources[id],
    passed: [...recorded[id].visible, ...recorded[id].independent].every(({ passed }) => passed),
  })
  return {
    fixes: recorded,
    review: await reviewInCopy(server, fix("reference"), fix("allowed")),
  }
}
