import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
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

/** An AG-UI run on the lane the Hono and Vercel targets use: stores opened per request. */
async function run(thrown: string) {
  const appRoot = await mkdtemp(join(import.meta.dirname, "../.agui-hostile-"))
  cleanup.push(() => rm(appRoot, { force: true, recursive: true, maxRetries: 5 }))
  for (const [path, source] of Object.entries({
    "package.json": '{"type":"module"}',
    "b4.config.ts": "export default {}",
    "src/app/job/index.ts": `export const workflow = async () => { throw ${thrown} }`,
  })) {
    await mkdir(dirname(join(appRoot, path)), { recursive: true })
    await writeFile(join(appRoot, path), source)
  }
  const server = await startRuntimeServer({
    appRoot,
    port: 0,
    host: "127.0.0.1",
    requestStores: () => ({}),
  })
  cleanup.push(server.close)
  const response = await fetch(`${server.url}/agui/${encodeURIComponent("/job#workflow")}`, {
    method: "POST",
    headers: { accept: "text/event-stream", "content-type": "application/json" },
    body: JSON.stringify({
      threadId: crypto.randomUUID(),
      runId: crypto.randomUUID(),
      state: {},
      messages: [{ id: crypto.randomUUID(), role: "user", content: "go" }],
      tools: [],
      context: [],
      forwardedProps: {},
    }),
  })
  const text = await response.text()
  const events = text
    .split("\n\n")
    .filter((frame) => frame.startsWith("data: "))
    .map((frame) => JSON.parse(frame.slice("data: ".length)))
  return events.at(-1)
}
const getter = (key: string) =>
  `Object.defineProperty(new Error("kept message"), "${key}", { get() { throw new Error("hostile") } })`
const revoked = (target: string) =>
  `(() => { const { proxy, revoke } = Proxy.revocable(${target}, {}); revoke(); return proxy })()`

it.each([
  ["an ordinary error", `new Error("kept message")`, 'error=Error message="kept message"'],
  ["an error with a throwing code getter", getter("code"), 'error=Error message="kept message"'],
  ["an error with a throwing name getter", getter("name"), 'error=Error message="kept message"'],
  ["an error with a throwing message getter", getter("message"), "error=Error"],
  ["a revoked Proxy", revoked("{}"), "error=unprintable"],
  [
    "an error whose prototype is a revoked Proxy",
    `Object.setPrototypeOf(new Error("kept message"), ${revoked("new Error()")})`,
    "error=unprintable",
  ],
])(
  "ends the stream with RUN_ERROR when a route throws %s",
  async (_, thrown, cause) => {
    const last = await run(thrown)
    expect(last).toEqual({ type: "RUN_ERROR", message: "Run execution failed" })
    expect(errors.mock.calls).toHaveLength(1)
    expect(String(errors.mock.calls[0]?.[0])).toMatch(/^B4\.run run failed — /)
    expect(String(errors.mock.calls[0]?.[0])).toContain(cause)
  },
  60_000,
)
