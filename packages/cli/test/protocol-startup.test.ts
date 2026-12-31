import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { allow, defineAuth } from "@b4run/sdk"
import type { RuntimeStorageFactory } from "@b4run/sdk/agent-protocol"
import { sqliteRuntimeStorage } from "@b4run/sqlite-storage"
import { afterEach, expect, it, vi } from "vitest"
import { createRuntimeFetchHandler } from "../src/lib/dev/runtime-fetch-handler.ts"
import { serveRuntime } from "../src/lib/dev/serve-runtime.ts"
import { EXECUTION_POLL_MS } from "../src/lib/runtime/ownership.ts"

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close()
})

async function fixture() {
  const appRoot = await mkdtemp(join(import.meta.dirname, "../.protocol-startup-"))
  cleanups.push(() => rm(appRoot, { force: true, recursive: true, maxRetries: 5 }))
  await writeFile(join(appRoot, "package.json"), '{"type":"module"}')
  await writeFile(join(appRoot, "b4.config.ts"), "export default {}")
  const output = join(appRoot, "results")
  const dir = join(appRoot, "src/app/job")
  await mkdir(dir, { recursive: true })
  await writeFile(
    join(dir, "index.ts"),
    `
    import { appendFile } from "node:fs/promises"
    export const workflow = async (input, ctx) => {
      await appendFile(${JSON.stringify(output)}, input.value + ":" + ctx.middleware.tenant)
      return { ok: true }
    }
  `,
  )
  const boot = async (
    options: Omit<Parameters<typeof createRuntimeFetchHandler>[0], "appRoot"> = {},
  ) => {
    const handler = await createRuntimeFetchHandler({ appRoot, ...options })
    cleanups.push(handler.close)
    return handler
  }
  return { appRoot, output, boot }
}

function instrument(
  root: string,
  listCandidates: () => Promise<string[]>,
  onClose?: () => void,
): RuntimeStorageFactory {
  return (register) =>
    sqliteRuntimeStorage(root)((backend) => {
      if (!backend.execution) throw new Error("Missing durable execution backend")
      return register({
        ...backend,
        execution: { ...backend.execution, listCandidates },
        async close() {
          await backend.close()
          onClose?.()
        },
      })
    })
}

it("keeps a fresh Node boot free of protocol database writes", async () => {
  const { appRoot, boot } = await fixture()
  const handler = await boot()
  await handler.close()
  expect(existsSync(join(appRoot, ".b4", "agent-protocol"))).toBe(false)
})

it.each(["default", "injected", "configured"])(
  "recovers accepted %s work on restart with no new requests",
  async (target) => {
    const { appRoot, output, boot } = await fixture()
    const root = target === "default" ? appRoot : join(appRoot, "other")
    if (root !== appRoot) await mkdir(root)
    if (target === "configured") {
      await writeFile(
        join(appRoot, "b4.config.ts"),
        `import { sqliteRuntimeStorage } from "@b4run/sqlite-storage"
         export default { runtimeStorage: sqliteRuntimeStorage(${JSON.stringify(root)}) }`,
      )
    }
    // Prevent claims in this process to reproduce a restart after durable acceptance.
    const first = await boot({
      runtimeStorage: instrument(root, async () => []),
      middleware: () => allow({ tenant: "west" }),
    })
    const response = await first.fetch(
      new Request("http://localhost/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          agent_id: "/job#workflow",
          thread_id: crypto.randomUUID(),
          if_not_exists: "create",
          input: { value: "once" },
        }),
      }),
    )
    expect(response.status, await response.text()).toBe(200)
    await first.close()
    expect(existsSync(output)).toBe(false)
    const options = target === "injected" ? { runtimeStorage: sqliteRuntimeStorage(root) } : {}
    const second = await boot(options)
    await vi.waitFor(async () => expect(await readFile(output, "utf8")).toBe("once:west"), {
      timeout: 3000,
    })
    await second.close()
    // Hot reload must be able to acquire this installation again.
    const third = await boot(options)
    await third.close()
    expect(await readFile(output, "utf8")).toBe("once:west")
  },
  15000,
)

it("releases storage and leaves no poller after the initial recovery scan fails", async () => {
  const { appRoot, boot } = await fixture()
  const scan = vi.fn(async (): Promise<string[]> => {
    throw new Error("startup failed")
  })
  const closed = vi.fn()
  await expect(boot({ runtimeStorage: instrument(appRoot, scan, closed) })).rejects.toThrow(
    "startup failed",
  )
  expect(closed).toHaveBeenCalledTimes(1)
  const next = await boot()
  await new Promise((resolve) => setTimeout(resolve, EXECUTION_POLL_MS + 50))
  expect(scan).toHaveBeenCalledTimes(1)
  await next.close()
}, 10000)

it.each(["fetch", "server"])(
  "retries a failed storage release on a later %s close",
  async (target) => {
    const { appRoot, boot } = await fixture()
    let attempts = 0
    const runtimeStorage: RuntimeStorageFactory = (register) =>
      sqliteRuntimeStorage(appRoot)((backend) =>
        register({
          ...backend,
          async close() {
            if (++attempts === 1) throw new Error("release uncertain")
            await backend.close()
          },
        }),
      )
    const handler =
      target === "fetch"
        ? await boot({ runtimeStorage })
        : await serveRuntime({
            appRoot,
            host: "127.0.0.1",
            port: 0,
            installSignalHandlers: true,
            runtimeStorage,
          })
    if ("url" in handler) cleanups.push(handler.close)
    await expect(handler.close()).rejects.toThrow("release uncertain")
    if ("state" in handler) {
      expect(handler.state.closed).toBe(false)
      expect(handler.state.acceptingRequests).toBe(false)
    }
    await handler.close()
    if ("state" in handler) expect(handler.state.closed).toBe(true)
    expect(attempts).toBe(2)
    await (await boot()).close()
  },
)

it("releases the installation and disposes middleware and auth even after a poll fails", async () => {
  const { appRoot, boot } = await fixture()
  const events: string[] = []
  let fail = false
  const failed = vi.fn()
  const handler = await boot({
    runtimeStorage: instrument(
      appRoot,
      async () => {
        if (fail) {
          fail = false
          failed()
          throw new Error("poll failed")
        }
        return []
      },
      () => events.push("storage"),
    ),
    auth: defineAuth({
      authenticate: () => ({ id: "alice" }),
      setup() {},
      dispose() {
        events.push("auth")
      },
    }),
    middleware: {
      setup() {},
      handle: () => allow({}),
      dispose() {
        events.push("middleware")
      },
    },
  })
  const request = new Request("http://localhost/agents/search", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  })
  const result = await handler.fetch(request)
  expect(result.status, await result.text()).toBe(200)
  fail = true
  await vi.waitFor(() => expect(failed).toHaveBeenCalledTimes(1), {
    timeout: EXECUTION_POLL_MS * 3,
  })
  await expect(handler.close()).rejects.toThrow("poll failed")
  expect(events).toEqual(["storage", "middleware", "auth"])
  await handler.close()
  expect(events).toEqual(["storage", "middleware", "auth"])
  await (await boot()).close()
}, 10000)

it("executes only request-owned wait and stream work on reduced hosts", async () => {
  const { appRoot, output, boot } = await fixture()
  const scan = vi.fn(async () => [] as string[])
  const handler = await boot({
    protocolProfile: "host-reduced",
    runtimeStorage: instrument(appRoot, scan),
    middleware: () => allow({ tenant: "west" }),
  })
  const agent_id = "/job#workflow"
  const agent = await handler.fetch(
    new Request("http://localhost/agents/" + encodeURIComponent(agent_id)),
  )
  expect(await agent.json()).toMatchObject({
    capabilities: {
      "run.b4.controls": { rollback: false },
      "run.b4.protocol": {
        profile: "host-reduced",
        webhooks: false,
        backgroundRuns: false,
        continueAfterDisconnect: false,
        transports: { websocket: false },
      },
    },
  })
  const post = (path: string, value: string, extra = {}) =>
    handler.fetch(
      new Request("http://localhost" + path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: AbortSignal.timeout(5000),
        body: JSON.stringify({
          agent_id,
          thread_id: crypto.randomUUID(),
          if_not_exists: "create",
          input: { value },
          ...extra,
        }),
      }),
    )
  for (const response of [
    await post("/runs", "queued"),
    await post("/runs/stream", "continue", { on_disconnect: "continue" }),
  ]) {
    expect(response.status, await response.text()).toBe(422)
  }
  expect(existsSync(output)).toBe(false)
  const thread_id = crypto.randomUUID()
  const wait = await post("/runs/wait", "wait", { thread_id })
  expect(wait.status).toBe(200)
  const { run } = (await wait.json()) as { run: { run_id: string } }
  for (const suffix of ["", "&wait=true"]) {
    const rollback = await handler.fetch(
      new Request(`http://localhost/runs/${run.run_id}/cancel?action=rollback${suffix}`, {
        method: "POST",
        signal: AbortSignal.timeout(5000),
      }),
    )
    expect(rollback.status).toBe(422)
    expect(await rollback.json()).toMatchObject({ code: "not_supported" })
  }
  // A rejected rollback must not leave the Thread in maintenance.
  const stream = await post("/runs/stream", "stream", { thread_id })
  const body = await stream.text()
  expect(stream.status, body).toBe(200)
  expect(body).toContain("event: end")
  expect(await readFile(output, "utf8")).toBe("wait:weststream:west")
  expect(scan).not.toHaveBeenCalled()
}, 15000)
