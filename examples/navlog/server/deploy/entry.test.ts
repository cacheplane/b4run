import { spawn } from "node:child_process"
import { once } from "node:events"
import { request as httpRequest, type IncomingHttpHeaders } from "node:http"
import { fileURLToPath } from "node:url"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

// Boots the production entry (main.mjs) the way the Railway image does. Needs
// `b4 build` output, so it runs through `npm run test:deploy`, not `npm test`.
const appRoot = fileURLToPath(new URL("..", import.meta.url))
let child: ReturnType<typeof spawn>
let url = ""

async function waitForListening(proc: ReturnType<typeof spawn>): Promise<string> {
  let buffer = ""
  for await (const chunk of proc.stdout as AsyncIterable<Buffer>) {
    buffer += chunk.toString()
    const m = /listening on (http:\/\/[^\s]+)/.exec(buffer)
    if (m) return m[1] as string
  }
  throw new Error(`entry exited before listening:\n${buffer}`)
}

const TOKEN = "test-secret-0123456789abcdefghijklmnop"

/** Boots main.mjs with `env` and resolves with its exit code and stderr. */
async function bootAndExit(
  env: Record<string, string>,
): Promise<{ code: number | null; stderr: string }> {
  const proc = spawn(process.execPath, ["main.mjs"], {
    cwd: appRoot,
    env: {
      ...process.env,
      PORT: "0",
      HOST: "127.0.0.1",
      B4_ALLOW_UNGUARDED: "",
      RAILWAY_ENVIRONMENT: "",
      RAILWAY_ENVIRONMENT_NAME: "",
      RAILWAY_ENVIRONMENT_ID: "",
      ...env,
    },
    timeout: 20_000,
    stdio: ["ignore", "ignore", "pipe"],
  })
  let stderr = ""
  proc.stderr?.on("data", (chunk: Buffer) => {
    stderr += chunk.toString()
  })
  const [code] = (await once(proc, "exit")) as [number | null]
  return { code, stderr }
}

describe("main.mjs refuses to boot unguarded as a deployment", () => {
  it("exits when DATABASE_URL is set and B4_INTERNAL_TOKEN is not", async () => {
    const { code, stderr } = await bootAndExit({
      B4_INTERNAL_TOKEN: "",
      DATABASE_URL: "postgres://user:pass@127.0.0.1:1/never",
    })
    expect(code).not.toBe(0)
    expect(stderr).toContain("Refusing to boot: B4_INTERNAL_TOKEN is not set")
  })

  it("exits on Railway without a token, whichever environment variable says so", async () => {
    for (const name of [
      "RAILWAY_ENVIRONMENT",
      "RAILWAY_ENVIRONMENT_NAME",
      "RAILWAY_ENVIRONMENT_ID",
    ]) {
      const { code, stderr } = await bootAndExit({
        B4_INTERNAL_TOKEN: "",
        DATABASE_URL: "",
        [name]: "production",
      })
      expect(code).not.toBe(0)
      expect(stderr).toContain("Refusing to boot: B4_INTERNAL_TOKEN is not set")
    }
  })

  it("boots unguarded on Railway when B4_ALLOW_UNGUARDED=1 says so", async () => {
    const proc = spawn(process.execPath, ["main.mjs"], {
      cwd: appRoot,
      env: {
        ...process.env,
        PORT: "0",
        HOST: "127.0.0.1",
        B4_INTERNAL_TOKEN: "",
        DATABASE_URL: "",
        RAILWAY_ENVIRONMENT: "production",
        B4_ALLOW_UNGUARDED: "1",
      },
      stdio: ["ignore", "pipe", "inherit"],
    })
    try {
      const listening = await waitForListening(proc)
      const res = await fetch(new URL("/healthz", listening))
      expect(res.status).toBe(200)
    } finally {
      proc.kill("SIGTERM")
      if (proc.exitCode === null) await once(proc, "exit")
    }
  })

  it("exits when the token is shorter than 32 characters", async () => {
    const { code, stderr } = await bootAndExit({ B4_INTERNAL_TOKEN: "short", DATABASE_URL: "" })
    expect(code).not.toBe(0)
    expect(stderr).toContain("at least 32 characters")
  })
})

it("requires a valid coordinated Postgres namespace when DATABASE_URL is set", async () => {
  // Valid for the older stores, too long once the runtime namespace is added.
  // The boot-time check precedes any connection to the loopback sentinel.
  const { code, stderr } = await bootAndExit({
    B4_INTERNAL_TOKEN: TOKEN,
    DATABASE_URL: "postgres://user:pass@127.0.0.1:1/never",
    B4_PG_TABLE_PREFIX: "x".repeat(36),
  })
  expect(code).not.toBe(0)
  expect(stderr).toContain("runtime SQL identifier exceeds maximum length")
})

describe("main.mjs behind the internal-token guard", () => {
  beforeAll(async () => {
    child = spawn(process.execPath, ["main.mjs"], {
      cwd: appRoot,
      env: {
        ...process.env,
        PORT: "0",
        HOST: "127.0.0.1",
        B4_INTERNAL_TOKEN: TOKEN,
        DATABASE_URL: "",
      },
      stdio: ["ignore", "pipe", "inherit"],
    })
    url = await waitForListening(child)
  }, 60_000)

  afterAll(async () => {
    if (child.exitCode !== null) return
    child.kill("SIGTERM")
    await once(child, "exit")
  })

  it("answers the health check without a token", async () => {
    const res = await fetch(new URL("/healthz", url))
    expect(res.status).toBe(200)
  })

  // Keep the target raw: fetch(new URL(...)) would normalize dot segments
  // before main.mjs sees them, hiding a prefix-based exemption regression.
  async function rawRequest(
    path: string,
    method = "GET",
  ): Promise<{ status: number; headers: IncomingHttpHeaders; body: string }> {
    return await new Promise((resolve, reject) => {
      const request = httpRequest(url, { path, method, agent: false }, (response) => {
        let body = ""
        response.setEncoding("utf8")
        response.on("data", (chunk: string) => {
          body += chunk
          if (Buffer.byteLength(body) > 64 * 1024) {
            response.destroy(new Error("Probe response exceeded its test bound"))
          }
        })
        response.on("end", () =>
          resolve({ status: response.statusCode ?? 0, headers: response.headers, body }),
        )
        response.on("error", reject)
        response.on("aborted", () => reject(new Error("Probe response aborted")))
      })
      request.setTimeout(4_000, () => request.destroy(new Error("Probe request timed out")))
      request.on("error", reject)
      request.end()
    })
  }

  it.each(["/readyz", "/readyz?probe=1", "/some/../readyz"])(
    "runs the real readiness probe without a token for raw GET %s",
    async (path) => {
      const response = await rawRequest(path)
      expect(response.status).toBe(200)
      expect(response.headers["cache-control"]).toBe("no-store")
      expect(JSON.parse(response.body)).toEqual({
        status: "ready",
        checks: {
          coordinator: { status: "ready" },
          memoryStore: { status: "ready" },
          checkpointer: { status: "ready" },
          permissionsStore: { status: "ready" },
          threadsStore: { status: "ready" },
        },
      })
    },
  )

  it.each(["HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])(
    "keeps raw %s /readyz behind the token guard",
    async (method) => {
      const response = await rawRequest("/readyz", method)
      expect(response.status).toBe(401)
      if (method !== "HEAD") expect(JSON.parse(response.body)).toEqual({ error: "unauthorized" })
    },
  )

  it.each([
    "/readyz/",
    "/readyz-extra",
    "/readyz/../threads",
    "/readyz/%2e%2e/threads",
    "/readyz/../memory/namespaces",
    "/healthz/../threads",
    "/readyz/%2Fthreads",
    "/%72eadyz",
    "/READYZ",
    "//",
  ])("refuses a tokenless raw GET target that is not a probe: %s", async (path) => {
    const response = await rawRequest(path)
    expect(response.status).toBe(401)
    expect(JSON.parse(response.body)).toEqual({ error: "unauthorized" })
  })

  it("refuses a runtime route without the token", async () => {
    const res = await fetch(new URL("/threads", url), { method: "POST", body: "{}" })
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: "unauthorized" })
  })

  it("refuses a runtime route with the wrong token", async () => {
    const res = await fetch(new URL("/threads", url), {
      method: "POST",
      headers: { "x-internal-token": "not-the-secret" },
      body: "{}",
    })
    expect(res.status).toBe(401)
  })

  it("serves a runtime route with the token", async () => {
    const res = await fetch(new URL("/threads", url), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-internal-token": TOKEN,
        "x-b4-visitor": "v-deploytest",
      },
      body: "{}",
    })
    expect(res.status).toBe(200)
  })

  it("keeps a visitor's thread from every other visitor", async () => {
    const as = (visitor: string) => ({
      "content-type": "application/json",
      "x-internal-token": TOKEN,
      "x-b4-visitor": visitor,
    })
    const created = await fetch(new URL("/threads", url), {
      method: "POST",
      headers: as("v-owner0001"),
      body: "{}",
    })
    expect(created.status).toBe(200)
    const { thread_id: threadId } = (await created.json()) as { thread_id: string }

    const own = await fetch(new URL(`/threads/${threadId}`, url), { headers: as("v-owner0001") })
    expect(own.status).toBe(200)
    const other = await fetch(new URL(`/threads/${threadId}`, url), { headers: as("v-other0001") })
    expect(other.status).not.toBe(200)
    const anonymous = await fetch(new URL(`/threads/${threadId}`, url), {
      headers: { "x-internal-token": TOKEN },
    })
    expect(anonymous.status).not.toBe(200)
  })
})
