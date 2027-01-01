import { createServer, type IncomingHttpHeaders, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest"
import { briefJsonSchema } from "../../../brief/kit"

/**
 * The CopilotKit route forwards the visitor id (and, when deployed, the
 * internal token) on EVERY upstream call, including the ones CopilotKit makes
 * after the handler has returned its streaming response. The agent is shared
 * across requests, so the id travels through `AsyncLocalStorage`; this pins
 * that it survives into the run and the capabilities read.
 */
const seen: { method: string; url: string; headers: IncomingHttpHeaders; body: string }[] = []
let server: Server
let route: typeof import("./route")
/** Ends the run on `t-live`, which the fake server otherwise holds open. */
let finishLiveRun = () => {}

function connectRequest(threadId: string, headers: Record<string, string> = {}): Request {
  return new Request("http://navlog.test/api/copilotkit/agent/default/connect", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({
      threadId,
      runId: "c-1",
      messages: [],
      tools: [],
      context: [],
      state: {},
      forwardedProps: {},
    }),
  })
}

function runRequest(headers: Record<string, string> = {}, threadId = "t-1"): Request {
  return new Request("http://navlog.test/api/copilotkit/agent/default/run", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({
      threadId,
      runId: "r-1",
      state: {},
      messages: [{ id: "m-1", role: "user", content: "hello" }],
      tools: [],
      context: [],
      forwardedProps: {},
    }),
  })
}

beforeAll(async () => {
  server = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk as Buffer)
    seen.push({
      method: request.method ?? "",
      url: request.url ?? "",
      headers: request.headers,
      body: Buffer.concat(chunks).toString("utf8"),
    })
    const replay = /^\/threads\/([0-9a-f-]{36})$/.exec(request.url ?? "")
    if (request.method === "GET" && replay !== null) {
      if (request.headers["b4-native-thread-id"] === "t-404") {
        response.writeHead(404, { "content-type": "application/json" })
        response.end(JSON.stringify({ code: "not_found", message: "Resource not found" }))
        return
      }
      response.writeHead(200, { "content-type": "application/json" })
      response.end(
        JSON.stringify({
          thread_id: replay[1],
          values: {
            agui: {
              events: [
                { type: "RUN_STARTED", threadId: "t-1", runId: "r-0", input: { messages: [] } },
                { type: "RUN_FINISHED", threadId: "t-1", runId: "r-0" },
              ],
              warnings: [],
              truncated: false,
            },
          },
        }),
      )
      return
    }
    if (request.method === "GET") {
      response.writeHead(200, { "content-type": "application/json" })
      response.end(
        JSON.stringify({
          agent_id: "/navlog#agent",
          capabilities: {
            "run.b4.agui": {
              v: 1,
              path: "/agui/%2Fnavlog%23agent",
              capabilities: { tools: { supported: true } },
            },
          },
        }),
      )
      return
    }
    const events = [
      { type: "RUN_STARTED", threadId: "t-1", runId: "r-1" },
      { type: "RUN_FINISHED", threadId: "t-1", runId: "r-1" },
    ]
    const frames = events.map((event) => `data: ${JSON.stringify(event)}\n\n`)
    response.writeHead(200, { "content-type": "text/event-stream" })
    if (seen.at(-1)?.body.includes('"threadId":"t-live"')) {
      response.write(frames[0])
      finishLiveRun = () => response.end(frames[1])
      return
    }
    response.end(frames.join(""))
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  vi.stubEnv("B4_SERVER_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}`)
  route = await import("./route")
})

afterAll(async () => {
  vi.unstubAllEnvs()
  server.closeAllConnections()
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

beforeEach(() => {
  // CopilotKit's telemetry reads the agent's capabilities during its first run.
  vi.stubEnv("COPILOTKIT_TELEMETRY_DISABLED", "true")
  seen.length = 0
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("copilotkit proxy route", () => {
  test("a run carries the visitor id from the cookie, and the token when deployed", async () => {
    vi.stubEnv("B4_INTERNAL_TOKEN", "server-secret")
    const response = await route.POST(runRequest({ cookie: "__Host-b4_visitor=v-returning01" }))
    await response.text()

    expect(response.status).toBe(200)
    expect(seen.map((entry) => entry.method)).toEqual(["POST"])
    expect(seen[0]?.headers["x-b4-visitor"]).toBe("v-returning01")
    expect(seen[0]?.headers["x-internal-token"]).toBe("server-secret")
  })

  test("a run asks for the brief kit's schema", async () => {
    const response = await route.POST(runRequest({ cookie: "b4_visitor=v-returning01" }, "t-brief"))
    await response.text()

    const body = JSON.parse(seen[0]?.body ?? "{}") as Record<string, unknown>
    expect(body.forwardedProps).toEqual({ responseSchema: briefJsonSchema })
    expect(body).not.toHaveProperty("hashbrown")
    expect(body.threadId).toBe("t-brief")
  })

  test("a first visit mints the cookie and forwards that same id, with no token in development", async () => {
    vi.stubEnv("B4_INTERNAL_TOKEN", "")
    const response = await route.POST(runRequest({}, "t-first-visit"))
    await response.text()

    const minted = /b4_visitor=(v-[A-Za-z0-9_-]+)/.exec(
      response.headers.get("set-cookie") ?? "",
    )?.[1]
    expect(minted).toBeDefined()
    expect(seen[0]?.headers["x-b4-visitor"]).toBe(minted)
    expect(seen[0]?.headers["x-internal-token"]).toBeUndefined()
  })

  test("the capabilities read behind /info carries the visitor id too", async () => {
    const response = await route.GET(
      new Request("http://navlog.test/api/copilotkit/info", {
        headers: { cookie: "b4_visitor=v-returning01" },
      }),
    )
    await response.text()

    expect(response.status).toBe(200)
    expect(seen.map((entry) => `${entry.method} ${entry.url}`)).toEqual([
      "GET /agents/%2Fnavlog%23agent",
    ])
    expect(seen[0]?.headers["x-b4-visitor"]).toBe("v-returning01")
  })

  test("a cross-origin call is refused before anything reaches the server", async () => {
    vi.stubEnv("B4_DEMO_ORIGINS", "https://navlog.b4.run")
    const response = await route.POST(runRequest({ origin: "https://evil.example" }))

    expect(response.status).toBe(403)
    expect(seen).toHaveLength(0)
  })

  test("connect replays the thread with the visitor id from the cookie, and the token when deployed", async () => {
    vi.stubEnv("B4_INTERNAL_TOKEN", "server-secret")
    const response = await route.POST(
      connectRequest("t-1", { cookie: "__Host-b4_visitor=v-returning01" }),
    )
    const body = await response.text()

    expect(response.status).toBe(200)
    expect(seen.map((entry) => `${entry.method} ${entry.url}`)).toEqual([
      "GET /threads/46e9bc34-76c9-8ea2-8fb1-7adac6cd9cda",
    ])
    expect(seen[0]?.headers["x-b4-visitor"]).toBe("v-returning01")
    expect(seen[0]?.headers["x-internal-token"]).toBe("server-secret")
    expect(seen[0]?.headers["b4-native-thread-id"]).toBe("t-1")
    expect(body).toContain("RUN_STARTED")
  })

  test("connecting to a thread the server does not know is an empty stream, not an error", async () => {
    const response = await route.POST(
      connectRequest("t-404", { cookie: "b4_visitor=v-returning01" }),
    )
    const body = await response.text()

    expect(response.status).toBe(200)
    expect(seen.map((entry) => entry.url)).toEqual([
      "/threads/ac1d741b-b14b-865c-af68-5b442cf18b2c",
    ])
    expect(body).not.toContain("RUN_STARTED")
  })

  test("a browser-sent visitor header reaches neither the replay nor the run", async () => {
    vi.stubEnv("B4_INTERNAL_TOKEN", "server-secret")
    const attack = {
      cookie: "__Host-b4_visitor=v-returning01",
      "x-b4-visitor": "v-attacker",
      "x-internal-token": "attacker-token",
      "b4-native-thread-id": "t-404",
      "b4-native-agent-id": "spoofed",
    }
    const connect = await route.POST(connectRequest("t-1", attack))
    await connect.text()
    const run = await route.POST(runRequest(attack))
    await run.text()

    expect(seen.length).toBeGreaterThanOrEqual(2)
    expect(seen[0]?.headers["b4-native-thread-id"]).toBe("t-1")
    for (const entry of seen) {
      expect(entry.headers["b4-native-agent-id"]).toBe("%2Fnavlog%23agent")
      expect(entry.headers["x-b4-visitor"]).toBe("v-returning01")
      expect(entry.headers["x-internal-token"]).toBe("server-secret")
    }
  })

  // CopilotKit's runner keeps its own copy of each run, apart from B4's storage.
  // `identifyUser` is what ties that copy to the visitor who made it.
  test("another visitor can't read or add to a visitor's thread", async () => {
    const owner = { cookie: "b4_visitor=v-returning01" }
    const other = { cookie: "b4_visitor=v-somebody02" }
    await (await route.POST(runRequest(owner, "t-owned"))).text()
    const messages = (headers: Record<string, string>) =>
      route.GET(
        new Request("http://navlog.test/api/copilotkit/threads/t-owned/messages", { headers }),
      )

    expect(await (await messages(owner)).text()).toContain("hello")
    expect(await (await messages(other)).text()).not.toContain("hello")

    seen.length = 0
    const run = await route.POST(runRequest(other, "t-owned"))
    await run.text()
    expect(run.status).toBe(404)
    expect(seen).toHaveLength(0)
  })

  test("only the visitor who started a run can stop it", async () => {
    const stop = async (cookie: string) => {
      const response = await route.POST(
        new Request("http://navlog.test/api/copilotkit/agent/default/stop/t-live", {
          method: "POST",
          headers: { cookie },
        }),
      )
      return (await response.json()) as { stopped?: boolean }
    }
    const run = await route.POST(runRequest({ cookie: "b4_visitor=v-returning01" }, "t-live"))
    const body = run.text()
    await vi.waitFor(() => expect(seen).toHaveLength(1))

    expect((await stop("b4_visitor=v-somebody02")).stopped).toBe(false)
    expect((await stop("b4_visitor=v-returning01")).stopped).toBe(true)
    finishLiveRun()
    await body
  })

  // The cookie is HTTP-only and unsigned: whoever holds the id is that visitor.
  // CopilotKit's thread list sends the owner's id to the page as `createdById`.
  test.each([
    ["in development", "", "b4_visitor"],
    ["when deployed", "server-secret", "__Host-b4_visitor"],
  ])("no CopilotKit route shows the page its visitor id, %s", async (_, token, cookieName) => {
    vi.stubEnv("B4_INTERNAL_TOKEN", token)
    const visitorId = "v-keepsecret03"
    const threadId = `t-secret-${cookieName}`
    const headers = { cookie: `${cookieName}=${visitorId}` }
    const url = (path: string) => `http://navlog.test/api/copilotkit/${path}`
    const get = (path: string) => route.GET(new Request(url(path), { headers }))
    const post = (path: string) => route.POST(new Request(url(path), { method: "POST", headers }))
    const shown = async (response: Response) =>
      JSON.stringify([...response.headers]) + (await response.text())

    expect(await shown(await route.POST(runRequest(headers, threadId)))).not.toContain(visitorId)
    const list = await shown(await get("threads"))
    expect(list).toContain(threadId)
    expect(list).toContain("createdById")
    expect(list).not.toContain(visitorId)
    for (const response of [
      await get("info"),
      await get(`threads/${threadId}/messages`),
      await get(`threads/${threadId}/events`),
      await get(`threads/${threadId}/state`),
      await route.POST(connectRequest(threadId, headers)),
      await post(`agent/default/stop/${threadId}`),
      await post("threads/clear"),
    ]) {
      expect(response.ok).toBe(true)
      expect(await shown(response)).not.toContain(visitorId)
    }
  })
})
