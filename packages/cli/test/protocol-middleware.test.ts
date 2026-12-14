import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { allow, defineAuth } from "@b4run/sdk"
import { afterEach, expect, it } from "vitest"
import { requestPrincipal } from "../src/lib/dev/auth.ts"
import { startRuntimeServer } from "../src/lib/dev/runtime-server.ts"
import { createExecutionHost } from "../src/lib/runtime/executor.ts"
import { createPermissionService, parkPermissions } from "../src/lib/runtime/permissions.ts"
import { body, fixture } from "./fixtures/protocol-admission.ts"

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close()
})

async function setup() {
  const appRoot = await mkdtemp(join(import.meta.dirname, "../.protocol-middleware-"))
  cleanups.push(() => rm(appRoot, { force: true, recursive: true, maxRetries: 5 }))
  await writeFile(join(appRoot, "package.json"), '{"type":"module"}')
  await writeFile(join(appRoot, "b4.config.ts"), "export default {}")
  for (const name of ["alpha", "beta"]) {
    const dir = join(appRoot, "src/app", name)
    await mkdir(dir, { recursive: true })
    await writeFile(
      join(dir, "index.ts"),
      `
      export const workflow = async (_, ctx) => ({
        principal: ctx.principal?.id ?? null,
        tenant: ctx.middleware?.scope?.tenant ?? null,
        route: ctx.middleware?.route ?? null,
      })
    `,
    )
  }
  const server = await startRuntimeServer({
    appRoot,
    port: 0,
    host: "127.0.0.1",
    auth: defineAuth({ authenticate: async () => ({ id: "alice" }) }),
    middleware: (request) =>
      allow({
        route: request.assistantId,
        scope: { tenant: request.headers["x-tenant"] ?? "read" },
        secret: "private-middleware-value",
        ...(request.headers["x-invalid"] ? { client: () => "not durable" } : {}),
      }),
  })
  cleanups.push(server.close)
  return (path: string, body?: unknown, tenant = "east", invalid = false) =>
    fetch(server.url + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        "content-type": "application/json",
        "x-tenant": tenant,
        ...(invalid ? { "x-invalid": "true" } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(10000),
    })
}

it("dispatches each workflow with its own approved private context and principal", async () => {
  const send = await setup()
  await Promise.all(
    ["east", "west"].map(async (tenant) => {
      const thread_id = crypto.randomUUID()
      const agent_id = tenant === "east" ? "/alpha#workflow" : "/beta#workflow"
      const response = await send(
        "/runs/wait",
        {
          agent_id,
          thread_id,
          if_not_exists: "create",
          input: {},
          metadata: { middlewareContext: { scope: { tenant: "caller" } } },
        },
        tenant,
      )
      const value = (await response.json()) as { run: { run_id: string } }
      expect(value).toMatchObject({
        run: { status: "success" },
        values: { tenant, route: agent_id, principal: "alice" },
      })
      expect(JSON.stringify(value)).not.toContain("private-middleware-value")
      for (const result of [
        await send(`/runs/${value.run.run_id}`),
        await send(`/threads/${thread_id}`),
        await send("/runs/search", { thread_id }),
      ]) {
        expect(result.status).toBe(200)
        expect(await result.text()).not.toContain("private-middleware-value")
      }
    }),
  )
}, 30000)

it("uses the resumer's principal and freshly authorized context on permission continuation", async () => {
  const f = await fixture()
  cleanups.push(() => f.close())
  const accepted = await f.admit(body({ on_completion: "keep" }))
  const permissions = createPermissionService({
    ...f.authority,
    grants: "off",
    async authorizeExecution(request, agentId) {
      await f.authority.authorizeAgent(request, agentId)
      return { tenant: requestPrincipal(request)?.id }
    },
  })
  const execution = createExecutionHost({
    storage: f.storage,
    permissions,
    async invoke({ run, store }) {
      await store.transaction((tx) =>
        parkPermissions(
          tx,
          run.run.run_id,
          [
            {
              interruptId: "approval",
              namespace: [],
              request: {
                kind: "tool",
                detail: { toolName: "example", suggestedPattern: "example" },
              },
              protectedProposal: { id: "approval" },
            },
          ],
          "off",
        ),
      )
      return {}
    },
  })
  cleanups.push(() => execution.close())
  await execution.tick()
  await execution.idle()
  const resumed = await permissions.respond(f.request("bob"), accepted.threadId, accepted.runId, {
    id: 1,
    method: "input.respond",
    params: { namespace: [], interruptId: "approval", response: { decision: "once" } },
  })
  const cut = await f.snapshot(accepted.threadId)
  const row = cut.runs.find((r) => r.run.run_id === resumed.runId)
  expect(row).toMatchObject({ principal: { id: "bob" }, middlewareContext: { tenant: "bob" } })
  expect(row?.run).not.toHaveProperty("middlewareContext")
})

it("rejects non-durable middleware context before creating a Run", async () => {
  const send = await setup()
  const response = await send("/runs", { agent_id: "/alpha#workflow", input: {} }, "east", true)
  expect(response.status).toBe(422)
  expect(await response.json()).toMatchObject({ code: "not_supported" })
  expect(await (await send("/runs/search", {})).json()).toEqual([])
})
