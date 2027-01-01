import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import type { B4Thread } from "@b4run/sdk/agent-protocol"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { startRuntimeServer } from "../src/lib/dev/runtime-server.ts"

const cleanup: Array<() => unknown> = []
let errors: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  errors = vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
  vi.restoreAllMocks()
})

/** A workflow that ignores its signal until the release file exists. */
async function makeApp(files: Record<string, string> = {}) {
  const appRoot = await mkdtemp(join(import.meta.dirname, "../.protocol-stuck-"))
  cleanup.push(() => rm(appRoot, { force: true, recursive: true, maxRetries: 5 }))
  const marks = join(appRoot, "marks")
  const release = join(appRoot, "release")
  for (const [path, source] of Object.entries({
    "package.json": '{"type":"module"}',
    "b4.config.ts": "export default {}",
    "src/app/job/index.ts": `import {appendFileSync, existsSync} from "node:fs"
import {setTimeout as sleep} from "node:timers/promises"
export const workflow = async (input) => {
  if (input.quick) return { quick: true }
  appendFileSync(${JSON.stringify(marks)}, "started ")
  while (!existsSync(${JSON.stringify(release)})) await sleep(20)
  appendFileSync(${JSON.stringify(marks)}, "ended ")
  if (input.fail) throw new Error("late failure")
  return { late: true }
}
`,
    ...files,
  })) {
    await mkdir(dirname(join(appRoot, path)), { recursive: true })
    await writeFile(join(appRoot, path), source)
  }
  cleanup.push(() => appendFile(release, "x"))
  return {
    release: () => appendFile(release, "x"),
    marks: () => readFile(marks, "utf8").catch(() => ""),
    async start(drainDeadlineMs?: number) {
      const server = await startRuntimeServer({
        appRoot,
        port: 0,
        host: "127.0.0.1",
        ...(drainDeadlineMs !== undefined ? { drainDeadlineMs } : {}),
      })
      cleanup.push(server.close)
      const post = (path: string, body: unknown) =>
        fetch(server.url + path, {
          method: "POST",
          headers: { accept: "text/event-stream", "content-type": "application/json" },
          body: JSON.stringify(body),
        })
      return {
        close: server.close,
        wait: (thread_id: string, input: unknown) =>
          post("/runs/wait", {
            agent_id: "/job#workflow",
            thread_id,
            if_not_exists: "create",
            input,
          }),
        agui: (threadId: string, content: string) =>
          post(`/agui/${encodeURIComponent("/job#workflow")}`, {
            threadId,
            runId: crypto.randomUUID(),
            state: {},
            messages: [{ id: crypto.randomUUID(), role: "user", content }],
            tools: [],
            context: [],
            forwardedProps: {},
          }),
        thread: async (id: string) =>
          (await (await fetch(`${server.url}/threads/${id}`)).json()) as B4Thread,
      }
    },
  }
}
const lines = (): string[] => errors.mock.calls.map((call: unknown[]) => String(call[0]))

it.each([{ fail: false }, { fail: true }])(
  "closes over a route that ignores its signal, and keeps its late outcome out ($fail)",
  async ({ fail }) => {
    const app = await makeApp()
    const before = await app.start(300)
    const id = crypto.randomUUID()
    before
      .wait(id, { fail })
      .then((r) => r.text())
      .catch(() => {})
    await vi.waitFor(async () => expect(await app.marks()).toBe("started "), { timeout: 10_000 })
    const startedAt = Date.now()
    await before.close()
    expect(Date.now() - startedAt).toBeLessThan(5_000)
    expect(await app.marks()).toBe("started ")

    const after = await app.start()
    const cut = await after.thread(id)
    expect(cut).toMatchObject({
      status: "idle",
      metadata: {
        b4: {
          run: { status: "interrupted", reason: "server_shutdown", effectsUncertain: true },
        },
      },
    })
    const runId = cut.metadata.b4.run?.runId
    expect(lines().filter((line) => line.includes(id))).toEqual([
      `B4.run route did not stop within the shutdown limit — thread=${id} run=${runId} route=/job#workflow`,
    ])

    await app.release()
    await vi.waitFor(async () => expect(await app.marks()).toBe("started ended "), {
      timeout: 10_000,
    })
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(await after.thread(id)).toEqual(cut)
    expect(lines().filter((line) => line.includes(id))).toHaveLength(1)

    const next = await after.wait(id, { quick: true })
    expect(JSON.parse(await next.text())).toMatchObject({ run: { status: "success" } })
  },
  60_000,
)

it("releases the sandbox a stuck route was using", async () => {
  const app = await makeApp({
    "b4.config.ts": `import { appendFileSync } from "node:fs"
import { fakeSandbox } from "@b4run/sandbox/testing"
const provider = fakeSandbox()
const release = provider.release.bind(provider)
provider.release = async (id) => {
  appendFileSync(new URL("./marks", import.meta.url), "released ")
  await release(id)
}
export default { sandbox: { provider } }
`,
  })
  const server = await app.start(300)
  server
    .wait(crypto.randomUUID(), {})
    .then((r) => r.text())
    .catch(() => {})
  await vi.waitFor(async () => expect(await app.marks()).toBe("started "), { timeout: 10_000 })
  await server.close()
  expect(await app.marks()).toBe("started released ")
}, 60_000)

it("ends the live AG-UI stream of an abandoned route as cancelled", async () => {
  const app = await makeApp()
  const server = await app.start(300)
  const body = server.agui(crypto.randomUUID(), "go").then((r) => r.text())
  await vi.waitFor(async () => expect(await app.marks()).toBe("started "), { timeout: 10_000 })
  await server.close()
  const last = (await body)
    .split("\n\n")
    .filter((frame) => frame.startsWith("data: "))
    .at(-1)
  expect(JSON.parse(last?.slice("data: ".length) ?? "{}")).toMatchObject({
    type: "RUN_FINISHED",
    outcome: { type: "cancelled" },
  })
}, 60_000)
