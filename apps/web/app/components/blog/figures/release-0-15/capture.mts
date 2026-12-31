/*
 * Records what the 0.15 post's figures show, from the published packages.
 *
 *   pnpm --dir apps/web exec tsx app/components/blog/figures/release-0-15/capture.mts
 *
 * Installs the pinned versions from npm into a temporary folder and imports only
 * from there, never from this workspace, then writes two files beside itself: capture.json, the
 * whole record, and endings.json, the part of it the figures show.
 */
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const VERSION = "0.15.0"
const PACKAGES = ["@b4run/sdk", "@b4run/langchain", "@b4run/ag-ui"]
const SHOWN_FIXTURES = [
  "result-completes-running-step",
  "run-error-settles-open",
  "interrupt-keeps-pending-open",
  "cancelled-run-settles-open",
]
const CAPTURE = fileURLToPath(new URL("./capture.json", import.meta.url))
const ENDINGS = fileURLToPath(new URL("./endings.json", import.meta.url))
const REPO_ROOT = fileURLToPath(new URL("../../../../../../../", import.meta.url))

const folder = mkdtempSync(join(tmpdir(), "b4-blog-capture-"))
try {
  writeFileSync(join(folder, "package.json"), JSON.stringify({ private: true, type: "module" }))
  execFileSync(
    "npm",
    [
      "install",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      "--save-exact",
      ...PACKAGES.map((name) => `${name}@${VERSION}`),
    ],
    { cwd: folder, stdio: "inherit" },
  )
  const { resolve } = createRequire(join(folder, "package.json"))
  const load = (specifier: string) => import(pathToFileURL(resolve(specifier)).href)

  const packages = Object.fromEntries(
    PACKAGES.map((name) => {
      const manifest = readFileSync(join(folder, "node_modules", name, "package.json"), "utf8")
      const { version } = JSON.parse(manifest) as { version: string }
      if (version !== VERSION) throw new Error(`Installed ${name}@${version}, not ${VERSION}`)
      return [name, version]
    }),
  )

  const { TOOL_STEP_FIXTURES, foldToolStepEvents } = await load("@b4run/sdk/testing")
  const { convertToolToLangChain } = await load("@b4run/langchain")
  const { stepLabel } = await load("@b4run/ag-ui/view")

  interface Step {
    readonly status: string
    readonly label?: string
  }
  /** The sentence the activity kit gives a step: its label, or the kit's own words. */
  const rowFor = (name: string, { status, label }: Step): string =>
    stepLabel({ name, status, args: "", ...(label !== undefined ? { label } : {}) })

  interface Event {
    readonly toolCallId?: string
    readonly toolCallName?: string
  }
  interface Fixture {
    readonly name: string
    readonly events: readonly Event[]
  }
  // Every shared fixture: each event, the state folded up to it, and each call's row.
  const fixtures = Object.fromEntries(
    (TOOL_STEP_FIXTURES as readonly Fixture[]).map(({ name, events }) => {
      // A later event may leave the call's name out, so the first one seen stands.
      const names = new Map<string, string>()
      for (const { toolCallId, toolCallName } of events) {
        if (toolCallId && toolCallName && !names.has(toolCallId))
          names.set(toolCallId, toolCallName)
      }
      const frames = events.map((event, index) => {
        const folded = foldToolStepEvents(events.slice(0, index + 1)) as {
          readonly steps: Readonly<Record<string, Step>>
        }
        const rows = Object.fromEntries(
          Object.entries(folded.steps).map(([id, step]) => [
            id,
            rowFor(names.get(id) ?? "lookup", step),
          ]),
        )
        return { event, folded, rows }
      })
      return [name, frames]
    }),
  )

  // One tool that throws, run through the published tool converter as a model's
  // call would be, without and then with `display.failed`.
  const TOOL = "searchCorpus"
  const input = { query: "KXYZ" }
  const error = "No airport matches KXYZ"
  const failedCall = async (display?: object) => {
    const tool = convertToolToLangChain({
      name: TOOL,
      schema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
      run: async () => {
        throw new Error(error)
      },
      ...(display ? { display } : {}),
    })
    const message = await tool.invoke({ type: "tool_call", id: "call-1", name: TOOL, args: input })
    const step = message.additional_kwargs.b4_step as Step
    return {
      status: step.status,
      ...(step.label !== undefined ? { label: step.label } : {}),
      row: rowFor(TOOL, step),
    }
  }
  const failedLabel = {
    tool: TOOL,
    input,
    error,
    withoutDisplay: await failedCall(),
    withDisplay: await failedCall({
      failed: ({ query }: typeof input, _error: string) => `Couldn't find ${query}`,
    }),
  }

  const shown = Object.fromEntries(
    SHOWN_FIXTURES.map((name) => {
      if (!fixtures[name]) throw new Error(`${VERSION} has no fixture named ${name}`)
      return [name, fixtures[name]]
    }),
  )
  writeFileSync(CAPTURE, JSON.stringify({ packages, fixtures, failedLabel }))
  writeFileSync(ENDINGS, JSON.stringify({ fixtures: shown, failedLabel }))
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
      ENDINGS,
    ],
    { cwd: REPO_ROOT, stdio: "inherit" },
  )
} finally {
  rmSync(folder, { recursive: true, force: true })
}
