import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, describe, expect, test } from "vitest"

import { startRuntimeServer } from "../src/lib/dev/runtime-server.ts"

const tempDirs: string[] = []
const servers: Array<{ close: () => Promise<void> }> = []
const CONCURRENT_RESUME_GATE = "__b4ConcurrentResumeGate"

interface ConcurrentResumeGate {
  executions: number
  readonly markStarted: () => void
  readonly wait: Promise<void>
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { force: true, recursive: true })))
  await Promise.all(servers.splice(0).map((server) => server.close()))
})

// Injected checkpoint snapshots belong to standalone, request-scoped installations.
describe("native AG-UI approval resume", () => {
  const pendingOne = [
    [
      "33a12321-3ec2-56a7-b4d7-0337886c4386",
      "__interrupt__",
      {
        id: "3336d0e0a2d4f198ef9aecd09cd7ac27",
        value: { interruptId: "perm-1" },
      },
    ],
  ] as const
  const pendingTwo = [
    ...pendingOne,
    [
      "44b23432-4fd3-67b8-c5e8-1448997d5497",
      "__interrupt__",
      {
        id: "4447e1f1b3e5a209fa0bfde10de8bd38",
        value: { interruptId: "perm-2" },
      },
    ],
  ] as const
  const resolvedOnce = { interruptId: "perm-1", status: "resolved", payload: "once" } as const

  test("accepts the canonical multi-entry resume envelope", async () => {
    const appRoot = await createCheckpointFixtureApp(pendingTwo)
    const server = await startRuntimeServer({ appRoot, requestStores: () => ({}) })
    servers.push(server)
    const threadId = "thread-multi"

    const response = await postResume(server.url, threadId, {
      resume: [
        { interruptId: "perm-1", status: "resolved", payload: "once" },
        { interruptId: "perm-2", status: "cancelled" },
      ],
      route: "/noop#graph",
    })

    expect(response.status).toBe(200)
    expect(await response.text()).toContain("RUN_FINISHED")
  })

  test("allows only one native resume to consume a pending snapshot while its holder is running", async () => {
    const appRoot = await createConcurrentResumeFixtureApp(pendingOne)
    const server = await startRuntimeServer({ appRoot, requestStores: () => ({}) })
    servers.push(server)
    const threadId = "thread-concurrent-resume"
    let markStarted: (() => void) | undefined
    const started = new Promise<void>((resolve) => {
      markStarted = resolve
    })
    let release: (() => void) | undefined
    const wait = new Promise<void>((resolve) => {
      release = resolve
    })
    const globals = globalThis as unknown as Record<string, ConcurrentResumeGate>
    globals[CONCURRENT_RESUME_GATE] = {
      executions: 0,
      markStarted: () => markStarted?.(),
      wait,
    }

    try {
      const winnerPromise = postResume(server.url, threadId, {
        resume: [resolvedOnce],
        route: "/noop#graph",
      })
      await started

      const loser = await postAgUiResume(server.url, threadId, [resolvedOnce])
      expect(loser.status).toBe(409)

      release?.()
      const winner = await winnerPromise
      expect(winner.status).toBe(200)
      await winner.text()
      expect(globals[CONCURRENT_RESUME_GATE]?.executions).toBe(1)

      const afterRelease = await postAgUiResume(server.url, threadId, [resolvedOnce])
      expect(afterRelease.status).toBe(200)
      await afterRelease.text()
      expect(globals[CONCURRENT_RESUME_GATE]?.executions).toBe(2)
    } finally {
      release?.()
      delete globals[CONCURRENT_RESUME_GATE]
    }
  })

  test("rejects an invalid resolved payload before checkpoint lookup", async () => {
    const appRoot = await createFixtureApp({
      "b4.config.ts": `
        export default {
          checkpointer: {
            getTuple: async () => { throw new Error("checkpoint lookup must not run"); },
          },
        };
      `,
      "package.json": '{"type":"module"}\n',
      "src/app/noop/index.ts": "export const graph = async () => ({ ok: true });\n",
    })
    const server = await startRuntimeServer({ appRoot, requestStores: () => ({}) })
    servers.push(server)

    const response = await postResume(server.url, "thread-invalid-payload", {
      resume: [{ interruptId: "perm-1", status: "resolved", payload: "later" }],
      route: "/noop#graph",
    })

    expect(response.status).toBe(400)
  })

  test("rejects an invalid resolved payload when no checkpoint exists", async () => {
    const appRoot = await createFixtureApp({
      "b4.config.ts": "export default {};\n",
      "package.json": '{"type":"module"}\n',
      "src/app/noop/index.ts": "export const graph = async () => ({ ok: true });\n",
    })
    const server = await startRuntimeServer({ appRoot, requestStores: () => ({}) })
    servers.push(server)

    const response = await postResume(server.url, "thread-missing-checkpoint", {
      resume: [{ interruptId: "perm-1", status: "resolved", payload: "later" }],
      route: "/noop#graph",
    })

    expect(response.status).toBe(400)
  })

  test("rejects an invalid resolved payload before a checkpoint ID mismatch", async () => {
    const appRoot = await createCheckpointFixtureApp(pendingOne)
    const server = await startRuntimeServer({ appRoot, requestStores: () => ({}) })
    servers.push(server)

    const response = await postResume(server.url, "thread-mismatched-checkpoint", {
      resume: [{ interruptId: "perm-stale", status: "resolved", payload: "later" }],
      route: "/noop#graph",
    })

    expect(response.status).toBe(400)
  })

  test.each([
    {
      name: "stale public ID",
      pendingWrites: pendingOne,
      resume: [{ interruptId: "perm-stale", status: "cancelled" }],
    },
    {
      name: "outer checkpoint alias instead of the public ID",
      pendingWrites: pendingOne,
      resume: [{ interruptId: "3336d0e0a2d4f198ef9aecd09cd7ac27", status: "cancelled" }],
    },
    {
      name: "duplicate public ID",
      pendingWrites: pendingOne,
      resume: [
        { interruptId: "perm-1", status: "cancelled" },
        { interruptId: "perm-1", status: "cancelled" },
      ],
    },
    {
      name: "partial pending set",
      pendingWrites: pendingTwo,
      resume: [{ interruptId: "perm-1", status: "cancelled" }],
    },
    {
      name: "extra public ID",
      pendingWrites: pendingOne,
      resume: [
        { interruptId: "perm-1", status: "cancelled" },
        { interruptId: "perm-extra", status: "cancelled" },
      ],
    },
    {
      name: "missing required set",
      pendingWrites: pendingOne,
      resume: [],
    },
  ])("returns 409 for an inexact resume set: $name", async ({ pendingWrites, resume }) => {
    const appRoot = await createCheckpointFixtureApp(pendingWrites)
    const server = await startRuntimeServer({ appRoot, requestStores: () => ({}) })
    servers.push(server)
    const threadId = `thread-inexact-${tempDirs.length}`

    const response = await postResume(server.url, threadId, {
      resume,
      route: "/noop#graph",
    })

    expect(response.status).toBe(409)
  })

  test.each([
    {
      name: "a malformed interrupt write",
      pendingWrites: [
        [
          "33a12321-3ec2-56a7-b4d7-0337886c4386",
          "__interrupt__",
          {
            id: "3336d0e0a2d4f198ef9aecd09cd7ac27",
            value: { interruptId: "perm-1" },
          },
        ],
        ["44b23432-4fd3-67b8-c5e8-1448997d5497", "__interrupt__", null],
      ],
    },
    {
      name: "duplicate checkpoint resume keys",
      pendingWrites: [
        [
          "33a12321-3ec2-56a7-b4d7-0337886c4386",
          "__interrupt__",
          {
            id: "3336d0e0a2d4f198ef9aecd09cd7ac27",
            value: { interruptId: "perm-1" },
          },
        ],
        [
          "44b23432-4fd3-67b8-c5e8-1448997d5497",
          "__interrupt__",
          {
            id: "3336d0e0a2d4f198ef9aecd09cd7ac27",
            value: { interruptId: "perm-2" },
          },
        ],
      ],
    },
  ])("returns structured 409 for $name", async ({ pendingWrites }) => {
    const appRoot = await createCheckpointFixtureApp(pendingWrites)
    const server = await startRuntimeServer({ appRoot, requestStores: () => ({}) })
    servers.push(server)
    const threadId = `thread-malformed-${tempDirs.length}`

    const response = await postResume(server.url, threadId, {
      resume: [{ interruptId: "perm-1", status: "cancelled" }],
      route: "/noop#graph",
    })

    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({
      error: {
        details: { code: "malformed_checkpoint" },
        kind: "request_error",
      },
    })
  })

  test("isolates missing native checkpoint from a current protocol Thread", async () => {
    const appRoot = await createCheckpointFixtureApp([])
    const server = await startRuntimeServer({ appRoot })
    servers.push(server)
    const threadId = crypto.randomUUID()
    const response = await postAgUiResume(server.url, threadId, [resolvedOnce])
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: { details: { code: "stale_interrupt" } } })
    const missing = await sendAnswers(server.url, threadId, {
      namespace: [],
      interruptId: "perm-1",
      response: { decision: "deny" },
    })
    expect(missing).toMatchObject({ type: "error", id: 4, error: "no_such_interrupt" })
  })
})

async function sendAnswers(url: string, threadId: string, params: unknown) {
  const response = await fetch(new URL(`/threads/${threadId}/commands`, url), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ method: "input.respond", id: 4, params }),
  })
  expect(response.status).toBe(200)
  return response.json()
}

test("rejects malformed input.respond envelopes before looking up any checkpoint", async () => {
  const server = await startRuntimeServer({ appRoot: await createCheckpointFixtureApp([]) })
  servers.push(server)
  const one = { namespace: [], interruptId: "perm-1", response: { decision: "once" } }
  const threadId = crypto.randomUUID()
  for (const invalid of [
    {},
    { interrupt_id: "perm-1", decision: "once" },
    { resume: [one], route: "/noop#graph" },
    { responses: null },
    { responses: [] },
    { responses: ["perm-1"] },
    { namespace: [], response: one.response },
    { ...one, namespace: "child" },
    { interruptId: one.interruptId, response: one.response },
    { namespace: [], interruptId: one.interruptId },
    { ...one, status: "cancelled" },
    { ...one, grant: "outside-response" },
    { ...one, responses: [one] },
    { responses: [{ ...one, metadata: {} }] },
    { responses: [{ ...one, unexpected: true }] },
    { responses: [one], checkpointId: crypto.randomUUID() },
  ]) {
    expect(await sendAnswers(server.url, threadId, invalid)).toMatchObject({
      type: "error",
      id: 4,
      error: "invalid_argument",
    })
  }
})
async function postResume(
  serverUrl: string,
  threadId: string,
  body: { route: string; resume: readonly unknown[] },
) {
  return postAgUiResume(serverUrl, threadId, body.resume)
}
async function postAgUiResume(
  serverUrl: string,
  threadId: string,
  resume: readonly unknown[],
): Promise<Response> {
  const routeKey = encodeURIComponent("/noop#graph")
  return fetch(new URL(`/agui/${routeKey}`, serverUrl), {
    body: JSON.stringify({
      context: [],
      forwardedProps: {},
      messages: [],
      resume,
      runId: crypto.randomUUID(),
      state: {},
      threadId,
      tools: [],
    }),
    headers: { accept: "text/event-stream", "content-type": "application/json" },
    method: "POST",
  })
}

async function createFixtureApp(files: Readonly<Record<string, string>>) {
  const appRoot = await mkdtemp(join(tmpdir(), "b4-cli-resume-"))
  tempDirs.push(appRoot)

  await Promise.all(
    Object.entries(files).map(async ([relativePath, source]) => {
      const filePath = join(appRoot, relativePath)
      await mkdir(join(filePath, ".."), { recursive: true })
      await writeFile(filePath, source, "utf8")
    }),
  )

  return appRoot
}

async function createCheckpointFixtureApp(pendingWrites: readonly unknown[]) {
  return createFixtureApp({
    "b4.config.ts": `
      let reads = 0;
      export default {
        checkpointer: {
          getTuple: async () => {
            reads += 1;
            // One decision under the resume claim, then a client park
            // race check under the native run slot before execution.
            if (reads > 2) throw new Error("unexpected additional checkpoint read");
            return { pendingWrites: ${JSON.stringify(pendingWrites)} };
          },
        },
      };
    `,
    "package.json": '{"type":"module"}\n',
    "src/app/noop/index.ts": "export const graph = async () => ({ ok: true });\n",
  })
}

async function createConcurrentResumeFixtureApp(pendingWrites: readonly unknown[]) {
  return createFixtureApp({
    "b4.config.ts": `
      export default {
        checkpointer: {
          getTuple: async () => ({ pendingWrites: ${JSON.stringify(pendingWrites)} }),
        },
      };
    `,
    "package.json": '{"type":"module"}\n',
    "src/app/noop/index.ts": `
      export const graph = async () => {
        const gate = globalThis[${JSON.stringify(CONCURRENT_RESUME_GATE)}];
        gate.executions += 1;
        if (gate.executions === 1) {
          gate.markStarted();
          await gate.wait;
        }
        return { executions: gate.executions };
      };
    `,
  })
}

test("resume middleware can reject a decision using the parsed body", async () => {
  const appRoot = await createCheckpointFixtureApp([
    [
      "33a12321-3ec2-56a7-b4d7-0337886c4386",
      "__interrupt__",
      { id: "3336d0e0a2d4f198ef9aecd09cd7ac27", value: { interruptId: "perm-1" } },
    ],
  ])
  let receivedBody: unknown
  const server = await startRuntimeServer({
    appRoot,
    middleware: (request) => {
      if (!request.url.startsWith("/agui/")) return { action: "continue" }
      receivedBody = request.body
      return { action: "reject", status: 403, body: { error: "Decision not allowed" } }
    },
  })
  servers.push(server)
  const body = {
    route: "/noop#graph",
    resume: [{ interruptId: "perm-1", status: "resolved", payload: "always" }],
  }

  const response = await postResume(server.url, "body-resume", body)

  expect(response.status).toBe(403)
  expect(receivedBody).toMatchObject({ threadId: "body-resume", resume: body.resume })
})

for (const endpoint of ["stream", "wait"]) {
  test(`AP ${endpoint} middleware receives the complete request envelope`, async () => {
    const appRoot = await createFixtureApp({
      "b4.config.ts": "export default {}",
      "package.json": '{ "type": "module" }',
      "src/app/noop/index.ts": "export const graph = async () => ({ ok: true });",
    })
    let receivedBody: unknown
    const server = await startRuntimeServer({
      appRoot,
      middleware: (request) => {
        receivedBody = request.body
        return { action: "reject", status: 403, body: { error: "Rejected" } }
      },
    })
    servers.push(server)
    const body = {
      agent_id: "/noop#graph",
      thread_id: crypto.randomUUID(),
      if_not_exists: "create",
      input: { selectedId: "record-1" },
    }

    const response = await fetch(new URL(`/runs/${endpoint}`, server.url), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })

    expect(response.status).toBe(404)
    expect(receivedBody).toEqual(body)
  })
}

test("GET Thread recovery omits the middleware body", async () => {
  const appRoot = await createCheckpointFixtureApp([])
  let hasBody: boolean | undefined
  const server = await startRuntimeServer({
    appRoot,
    middleware: (request) => {
      if (request.method === "GET") hasBody = Object.hasOwn(request, "body")
      return { action: "continue" }
    },
  })
  servers.push(server)
  const thread_id = crypto.randomUUID()
  const started = await fetch(new URL("/runs/wait", server.url), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      agent_id: "/noop#graph",
      thread_id,
      if_not_exists: "create",
      input: {},
    }),
  })
  expect(started.status).toBe(200)

  const response = await fetch(new URL(`/threads/${thread_id}`, server.url))

  expect(response.status).toBe(200)
  expect(hasBody).toBe(false)
})

test("AP middleware cannot mutate nested execution input through the body snapshot", async () => {
  const appRoot = await createFixtureApp({
    "b4.config.ts": "export default {}",
    "package.json": '{ "type": "module" }',
    "src/app/echo/index.ts": "export async function workflow(input) { return input }",
  })
  const server = await startRuntimeServer({
    appRoot,
    middleware: (request) => {
      const body = request.body as { input: { nested: { value: string } } }
      body.input.nested.value = "changed by middleware"
      return { action: "continue" }
    },
  })
  servers.push(server)

  const response = await fetch(new URL("/runs/wait", server.url), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      agent_id: "/echo#workflow",
      thread_id: crypto.randomUUID(),
      if_not_exists: "create",
      input: { nested: { value: "original" } },
    }),
  })
  const result = await response.text()

  expect(response.status).toBe(200)
  expect(result).toContain('"value":"original"')
  expect(result).not.toContain("changed by middleware")
})
