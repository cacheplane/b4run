/*
 * Records what the 0.8 post's figures show, from the published packages.
 *
 *   pnpm --dir apps/web exec tsx app/components/blog/figures/release-0-8/capture.mts
 *
 * Needs a running Docker and the network. Installs the pinned versions from npm
 * into a temporary folder, writes a small support app there and drives it with a
 * scripted model, importing only from that folder. Then writes capture.json, the
 * whole record, and shown.json, the part of it the figures show.
 *
 * The post covers 0.5 to 0.8.21. 0.8.28 is the first release under the current
 * package names, so it is the one recorded.
 */
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const VERSION = "0.8.28"
const PACKAGES = ["@b4run/sdk", "@b4run/core", "@b4run/cli", "@b4run/testing", "@b4run/sandbox"]
/** Peers of the packages above, at the same version, and what the app itself imports. */
const ALSO = [`@b4run/workspace@${VERSION}`, "vitest@4", "zod@4", "typescript@5"]
/**
 * 0.8.28 accepts newer LangGraph releases than it was built with, and resuming an
 * approval fails with today's. So npm resolves as it did when 0.8.28 came out.
 */
const PUBLISHED = "2026-09-09T12:00:00Z"
const CAPTURE = fileURLToPath(new URL("./capture.json", import.meta.url))
const SHOWN = fileURLToPath(new URL("./shown.json", import.meta.url))
const REPO_ROOT = fileURLToPath(new URL("../../../../../../../", import.meta.url))

/** The route in the post, word for word. */
const ROUTE = `import { agent } from "@b4run/sdk"

export default agent({
  model: "gpt-5.4-mini",
  systemPrompt: "Help customers with their orders and refund requests.",
  tools: {
    deny: ["deleteAccount"],
    constrain: {
      issueRefund: (args) => {
        const { amount } = args as { amount: number }
        if (amount > 200) return "Refunds over $200 go to a supervisor. Not issued."
        return { approve: true }
      },
    },
  },
})
`

/** Approval by name alone. */
const APPROVE_ROUTE = `import { agent } from "@b4run/sdk"

export default agent({
  model: "gpt-5.4-mini",
  systemPrompt: "Help customers with their orders and refund requests.",
  tools: { approve: ["issueRefund"] },
})
`

/** The same tool named in both lists, with a constraint that allows the call. */
const BOTH_ROUTE = `import { agent } from "@b4run/sdk"

export default agent({
  model: "gpt-5.4-mini",
  systemPrompt: "Help customers with their orders and refund requests.",
  tools: { approve: ["issueRefund"], constrain: { issueRefund: () => true } },
})
`

/** The sandbox config in the post, word for word. */
const SANDBOX_CONFIG = `import { config } from "@b4run/cli"
import { dockerSandbox } from "@b4run/sandbox"

export default config({
  sandbox: {
    provider: dockerSandbox({ image: "node:24-slim" }),
    network: { mode: "deny" },
  },
})
`

/** A tool that says it ran, and in which process. */
const tool = (name: string, input: string, result: string) => `
/** ${name} */
export default async function ${name}(input: ${input}) {
  const ran = ((globalThis as any).__ran ??= [])
  ran.push({ tool: "${name}", pid: process.pid })
  return ${result}
}
`
const TOOLS = {
  "lookupOrder.ts": tool(
    "lookupOrder",
    "{ orderId: string }",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the tool file's own template string.
    "`Order ${input.orderId}: delivered, $40`",
  ),
  "issueRefund.ts": tool(
    "issueRefund",
    "{ orderId: string; amount: number }",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the tool file's own template string.
    "`Refunded $${input.amount} for order ${input.orderId}`",
  ),
  "deleteAccount.ts": tool(
    "deleteAccount",
    "{ customerId: string }",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the tool file's own template string.
    "`Deleted ${input.customerId}`",
  ),
}

const CASES = [
  { id: "lookup", tool: "lookupOrder", args: { orderId: "1042" } },
  { id: "delete", tool: "deleteAccount", args: { customerId: "c-7" } },
  { id: "refund", tool: "issueRefund", args: { orderId: "1042", amount: 40 } },
  { id: "large-refund", tool: "issueRefund", args: { orderId: "1042", amount: 900 } },
]

/** One command, three questions: who am I, can I write beside the workspace, can I get out. */
const PROBE = [
  "id -u",
  "touch ../notes.txt 2>&1 && echo written",
  `node -e "fetch('https://example.com').then((r) => console.log(r.status), (e) => console.log(e.cause.code))"`,
].join("; ")

const folder = mkdtempSync(join(tmpdir(), "b4-blog-release-0-8-"))
const threads: string[] = []
const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf8" }).trim()

function writeApp(name: string, files: Readonly<Record<string, string>>): string {
  const root = join(folder, name)
  const all = {
    "package.json": JSON.stringify({ name, private: true, type: "module" }),
    "b4.config.ts": "export default {}\n",
    ...files,
  }
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}
const support = (route: string) => ({
  "src/app/support/index.ts": route,
  ...Object.fromEntries(
    Object.entries(TOOLS).map(([file, text]) => [`src/app/support/tools/${file}`, text]),
  ),
})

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
      `--before=${PUBLISHED}`,
      ...PACKAGES.map((name) => `${name}@${VERSION}`),
      ...ALSO,
    ],
    { cwd: folder, stdio: "inherit" },
  )
  const { resolve } = createRequire(join(folder, "package.json"))
  const packages = Object.fromEntries(
    PACKAGES.map((name) => {
      const manifest = readFileSync(join(folder, "node_modules", name, "package.json"), "utf8")
      const { version } = JSON.parse(manifest) as { version: string }
      if (version !== VERSION) throw new Error(`Installed ${name}@${version}, not ${VERSION}`)
      return [name, version]
    }),
  )

  // What each model request offered, read on its way to the scripted model.
  process.env.OPENAI_API_KEY = "test-not-used"
  let offered: string[][] = []
  const send = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    if (typeof init?.body === "string" && init.body.includes('"messages"')) {
      const { tools = [] } = JSON.parse(init.body) as {
        tools?: { function: { name: string } }[]
      }
      offered.push(tools.map(({ function: { name } }) => name).sort())
    }
    return send(input, init)
  }

  const { createAgentHarness, script } = await import(pathToFileURL(resolve("@b4run/testing")).href)
  interface Ran {
    readonly tool: string
    readonly pid: number
  }
  /** The tools whose own code ran since the last call, and whether in this process. */
  const takeRan = () => {
    const ran = ((globalThis as { __ran?: Ran[] }).__ran ?? []).splice(0)
    return ran.map(({ tool: name, pid }) => ({ tool: name, inAppProcess: pid === process.pid }))
  }
  interface Result {
    readonly threadId: string
    readonly interrupts: readonly { readonly interruptId: string; readonly kind: string }[]
    readonly toolResults: readonly { readonly name: string; readonly content: unknown }[]
    readonly finalMessage: string
  }
  const record = (result: Result) => {
    const requests = offered
    offered = []
    return {
      offered: requests,
      ran: takeRan(),
      // An interrupt's id is random, so it is left out of the record.
      interrupts: result.interrupts.map(({ interruptId: _, ...rest }) => rest),
      toolResults: result.toolResults,
      finalMessage: result.finalMessage,
    }
  }
  const once = (result: Result) =>
    result.interrupts.map(({ interruptId }) => ({
      interruptId,
      status: "resolved",
      payload: "once",
    }))

  // Figure 1: one route, four calls.
  const calls: unknown[] = []
  {
    const appRoot = writeApp("support", support(ROUTE))
    await using harness = await createAgentHarness({ appRoot, route: "/support#agent" })
    for (const { id, tool: name, args } of CASES) {
      harness.reset()
      const input = `Case ${id}`
      const result: Result = await harness.run({
        input,
        fixtures: script().user(input).callsTool(name, args, { id: "call-1" }).replies("Done."),
      })
      const first = record(result)
      const approved =
        result.interrupts.length > 0 ? record(await harness.resume({ resume: once(result) })) : null
      calls.push({ id, tool: name, args, ...first, ...(approved ? { approved } : {}) })
    }
  }

  // The same $40 refund under approve alone, and under approve and constrain.
  const refundUnder = async (name: string, route: string) => {
    const appRoot = writeApp(name, support(route))
    await using harness = await createAgentHarness({ appRoot, route: "/support#agent" })
    return record(
      await harness.run({
        input: `Case ${name}`,
        fixtures: script()
          .user(`Case ${name}`)
          .callsTool("issueRefund", { orderId: "1042", amount: 40 }, { id: "call-1" })
          .replies("Done."),
      }),
    )
  }
  const approveOnly = await refundUnder("approve", APPROVE_ROUTE)
  const both = await refundUnder("both", BOTH_ROUTE)

  // Figure 2: the same command, approved once, on the host and in the sandbox.
  // Then the same again with the sandbox's default network, for the post's text.
  const runProbe = async (name: string, config: Readonly<Record<string, string>>) => {
    const appRoot = writeApp(name, {
      ...support(`import { agent } from "@b4run/sdk"

export default agent({ model: "gpt-5.4-mini", systemPrompt: "Help customers." })
`),
      "workspace/.gitkeep": "",
      ...config,
    })
    await using harness = await createAgentHarness({ appRoot, route: "/support#agent" })
    const paused: Result = await harness.run({
      input: "Case probe",
      fixtures: script()
        .user("Case probe")
        .callsTool("runBash", { command: PROBE }, { id: "call-1" })
        .callsTool("lookupOrder", { orderId: "1042" }, { id: "call-2" })
        .replies("Done."),
    })
    threads.push(paused.threadId)
    const before = record(paused)
    const result: Result = await harness.resume({ resume: once(paused) })
    const after = record(result)
    const container = `b4-sbx-${paused.threadId}`
    const sandboxed = docker("ps", "-q", "--filter", `name=^${container}$`) !== ""
    return {
      paused: before,
      approved: after,
      fileBesideWorkspace: existsSync(join(appRoot, "notes.txt")),
      ...(sandboxed
        ? {
            container: JSON.parse(
              docker(
                "inspect",
                "--format",
                '{"user":{{json .Config.User}},"network":{{json .HostConfig.NetworkMode}},"readOnlyRoot":{{json .HostConfig.ReadonlyRootfs}},"tmpfs":{{json .HostConfig.Tmpfs}},"capDrop":{{json .HostConfig.CapDrop}}}',
                container,
              ),
            ),
          }
        : {}),
    }
  }
  const probe = {
    command: PROBE,
    app: { uid: process.getuid?.(), platform: process.platform },
    host: await runProbe("host", {}),
    sandbox: await runProbe("sandbox", { "b4.config.ts": SANDBOX_CONFIG }),
    sandboxDefaultNetwork: await runProbe("default-network", {
      "b4.config.ts": SANDBOX_CONFIG.replace('    network: { mode: "deny" },\n', ""),
    }),
  }

  // What "Always" allows: a longer command that starts like the approved one.
  let always: unknown
  {
    const appRoot = writeApp("always", { ...support(APPROVE_ROUTE), "workspace/.gitkeep": "" })
    await using harness = await createAgentHarness({ appRoot, route: "/support#agent" })
    const paused: Result = await harness.run({
      input: "Case always",
      fixtures: script()
        .user("Case always")
        .callsTool("runBash", { command: "id -u; echo first" }, { id: "call-1" })
        .callsTool("runBash", { command: "id -u; echo second" }, { id: "call-2" })
        .replies("Done."),
    })
    const asked = record(paused)
    const [request] = once(paused)
    const result = await harness.resume({ resume: [{ ...request, payload: "always" }] })
    always = { asked, answered: record(result) }
  }

  writeFileSync(
    CAPTURE,
    JSON.stringify({
      packages,
      resolvedBefore: PUBLISHED,
      sources: { route: ROUTE, approve: APPROVE_ROUTE, both: BOTH_ROUTE, sandbox: SANDBOX_CONFIG },
      calls,
      approveOnly,
      both,
      probe,
      always,
    }),
  )
  const outputOf = ({ approved }: Awaited<ReturnType<typeof runProbe>>) =>
    approved.toolResults.find(({ name }) => name === "runBash")?.content
  writeFileSync(
    SHOWN,
    JSON.stringify({
      calls,
      probe: {
        command: probe.command,
        app: probe.app,
        host: outputOf(probe.host),
        sandbox: outputOf(probe.sandbox),
      },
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
  // Closing a harness removes its container but keeps the thread's volume.
  for (const thread of threads) {
    docker("rm", "-f", `b4-sbx-${thread}`)
    docker("volume", "rm", "-f", `b4-sbx-vol-${thread}`)
  }
  rmSync(folder, { recursive: true, force: true })
}
