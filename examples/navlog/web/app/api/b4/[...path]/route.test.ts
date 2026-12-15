import { NextRequest } from "next/server"
import { afterEach, describe, expect, test, vi } from "vitest"
import { ownerCookieValue } from "../../../lib/proxy-guard"
import { GET } from "./route"

const agent = ["agents", "/navlog#agent"]
const items = ["store", "items"]
const address = { namespace: ["b4", "memory", "workspace=a%7Cb|route=/navlog"], key: "a+%/b" }
const query =
  "?namespace=b4&namespace=memory&namespace=workspace%3Da%257Cb%7Croute%3D%2Fnavlog&key=a%2B%25%2Fb"
const search = {
  namespace_prefix: ["b4", "memory"],
  filter: { status: "candidate" },
  limit: 50,
  offset: 0,
}
const approval = { ...address, if_revision: '"etag"' }
const intent = "8fc97113-3ae5-46c0-8022-c02e81227737"
const session = "__Host-b4_visitor=v-returning01"
const owner = `${session}; __Host-b4_demo_owner=${ownerCookieValue("owner-secret")}`

function json(body: unknown, headers: Record<string, string> = {}, method = "POST") {
  return {
    method,
    body: JSON.stringify(body),
    headers: { "content-type": "application/json", ...headers },
  }
}

function call(
  path: readonly string[],
  init?: ConstructorParameters<typeof NextRequest>[1],
  query = "",
): Promise<Response> {
  return GET(
    new NextRequest(
      `http://localhost/api/b4/${path.map(encodeURIComponent).join("/")}${query}`,
      init,
    ),
    {
      params: Promise.resolve({ path: [...path] }),
    },
  )
}

/** The headers the proxy sent upstream on its only fetch. */
function upstreamHeadersOf(fetchSpy: { mock: { calls: unknown[][] } }): Headers {
  const init = fetchSpy.mock.calls[0]?.[1] as RequestInit | undefined
  return new Headers(init?.headers)
}

describe("b4 proxy route", () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  test("forwards an allowed path to the resolved upstream URL", async () => {
    const fetchSpy = vi
      .spyOn(global, "fetch")
      .mockResolvedValue(
        new Response("{}", { status: 200, headers: { "content-type": "application/json" } }),
      )

    await call(agent)

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [url] = fetchSpy.mock.calls[0] as [string]
    expect(url).toBe("http://127.0.0.1:3002/agents/%2Fnavlog%23agent")
  })

  test("passes status and content-type but never caches scope or candidate data", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(
      new Response('{"ok":true}', {
        status: 201,
        headers: { "content-type": "application/json", "cache-control": "private, max-age=5" },
      }),
    )

    const response = await call(agent)

    expect(response.status).toBe(201)
    expect(response.headers.get("content-type")).toBe("application/json")
    expect(response.headers.get("cache-control")).toBe("no-store")
  })

  test("defaults to no-store when upstream sends no cache-control", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(new Response("{}", { status: 200 }))

    const response = await call(agent)

    expect(response.headers.get("cache-control")).toBe("no-store")
  })

  test("omits content-type rather than inventing one for a bodyless upstream reply", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(new Response(null, { status: 204 }))

    const response = await call(agent)

    expect(response.headers.has("content-type")).toBe(false)
  })

  // 403 rather than 404 on purpose: a 404 would read as "no such thing yet",
  // which hides a broken allowlist.
  test("rejects a path that is not on the allowlist without calling fetch", async () => {
    const fetchSpy = vi.spyOn(global, "fetch")

    const response = await call(["threads", "t1", "resume"], { method: "POST" })

    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: "Not proxied" })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  test("does not proxy thread state", async () => {
    const fetchSpy = vi.spyOn(global, "fetch")

    const response = await call(["threads", "t1", "state"])

    expect(response.status).toBe(403)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  test("returns 502 without disclosing the private upstream address", async () => {
    const cause = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:3002"), {
      code: "ECONNREFUSED",
    })
    vi.spyOn(global, "fetch").mockRejectedValue(
      Object.assign(new TypeError("fetch failed"), { cause }),
    )

    const response = await call(agent)

    expect(response.status).toBe(502)
    const body = (await response.json()) as { error: string }
    expect(body.error).not.toContain("127.0.0.1")
  })

  test("mints a visitor cookie and forwards the visitor id, with no token in development", async () => {
    vi.stubEnv("B4_INTERNAL_TOKEN", "")
    const fetchSpy = vi.spyOn(global, "fetch").mockResolvedValue(new Response("{}"))

    const response = await call(agent)

    const cookie = response.headers.get("set-cookie") ?? ""
    const minted = /b4_visitor=(v-[A-Za-z0-9_-]+)/.exec(cookie)?.[1]
    expect(minted).toBeDefined()
    expect(cookie).toContain("HttpOnly")
    expect(cookie).not.toContain("Secure")
    const sent = upstreamHeadersOf(fetchSpy)
    expect(sent.get("x-b4-visitor")).toBe(minted)
    expect(sent.has("x-internal-token")).toBe(false)
  })

  test("keeps an existing visitor cookie and injects the token when deployed", async () => {
    vi.stubEnv("B4_INTERNAL_TOKEN", "server-secret-0123456789abcdefghijkl")
    const fetchSpy = vi.spyOn(global, "fetch").mockResolvedValue(new Response("{}"))

    const response = await call(agent, {
      headers: { cookie: "__Host-b4_visitor=v-returning01" },
    })

    expect(response.headers.has("set-cookie")).toBe(false)
    const sent = upstreamHeadersOf(fetchSpy)
    expect(sent.get("x-b4-visitor")).toBe("v-returning01")
    expect(sent.get("x-internal-token")).toBe("server-secret-0123456789abcdefghijkl")
  })

  test("refuses a cross-origin call when an origin allowlist is set", async () => {
    vi.stubEnv("B4_DEMO_ORIGINS", "https://navlog.b4.run")
    const fetchSpy = vi.spyOn(global, "fetch")

    const response = await call(agent, {
      headers: { origin: "https://evil.example" },
    })

    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: "origin_not_allowed" })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  test("rejects malformed and unrestricted reads and writes before forwarding", async () => {
    vi.stubEnv("B4_INTERNAL_TOKEN", "secret")
    vi.stubEnv("B4_DEMO_ADMIN_TOKEN", "owner-secret")
    const spy = vi.spyOn(global, "fetch").mockImplementation(async () => Response.json({}))
    const discovery = await call(agent, { headers: { cookie: owner } })
    const scope = discovery.headers.get("x-navlog-review-scope")
    expect(scope).toBeTruthy()
    const headers = { cookie: owner, "x-navlog-review-scope": scope ?? "" }
    spy.mockClear()
    for (const request of [
      call(items, { headers }),
      call(items, { headers }, `${query}&key=x`),
      call(items, { headers }, `${query}&x=1`),
      call(items, { headers }, query.replace("b4&", "other&")),
      call(items, { headers }, query.replace("a%2B%25%2Fb", "%FF")),
      call(items, { headers }, query.replace("a%2B%25%2Fb", "%Z0")),
      call([...items, "search"], json({ ...search, filter: {} })),
      call([...items, "search"], json({ ...search, limit: -1 })),
      call([...items, "search"], json({ ...search, namespace_prefix: [] })),
      call([...items, "search"], json({ ...search, extra: true })),
      call([...items, "search"], json(search), "?key=a"),
      call([...items, "approve"], json(approval, headers)),
      call(
        [...items, "approve"],
        json({ ...approval, namespace: ["evil"] }, { ...headers, "idempotency-key": intent }),
      ),
      call(
        [...items, "approve"],
        json({ ...approval, if_revision: "*" }, { ...headers, "idempotency-key": intent }),
      ),
      call(items, json(address, headers, "DELETE")),
      call(items, json(address, { ...headers, "if-match": "*" }, "DELETE")),
      call(
        items,
        json({ ...address, namespace: [] }, { ...headers, "if-match": '"etag"' }, "DELETE"),
      ),
    ]) {
      const response = await request
      expect(response.status).toBe(403)
      expect(await response.json()).toEqual({ error: "Not proxied" })
    }
    expect(spy).not.toHaveBeenCalled()
  })

  test("permits shared candidate searches but restricts item reads, approvals and deletes to the owner", async () => {
    vi.stubEnv("B4_INTERNAL_TOKEN", "secret")
    vi.stubEnv("B4_DEMO_ADMIN_TOKEN", "owner-secret")
    const spy = vi.spyOn(global, "fetch").mockImplementation(async () => Response.json({}))
    expect((await call([...items, "search"], json(search))).status).toBe(200)
    for (const cookie of [session, `${session}; __Host-b4_demo_owner=owner-secret`]) {
      for (const request of [
        call(items, { headers: { cookie } }, query),
        call([...items, "approve"], json(approval, { cookie, "idempotency-key": intent })),
        call(items, json(address, { cookie, "if-match": '"etag"' }, "DELETE")),
      ]) {
        const response = await request
        expect(response.status).toBe(403)
        expect(await response.json()).toMatchObject({ error: "owner_only" })
      }
    }
    expect(spy).toHaveBeenCalledTimes(1)
  })

  test("isolates recovery by authenticated session and forwards only trusted identity and verified headers", async () => {
    vi.stubEnv("B4_INTERNAL_TOKEN", "secret")
    vi.stubEnv("B4_DEMO_ADMIN_TOKEN", "owner-secret")
    const spy = vi
      .spyOn(global, "fetch")
      .mockImplementation(async () => Response.json({}, { headers: { etag: '"etag"' } }))
    const discover = async (cookie: string) =>
      (await call(agent, { headers: { cookie } })).headers.get("x-navlog-review-scope")
    const scope = await discover(owner)
    expect(scope).toBeTruthy()
    expect(scope).not.toContain("secret")
    expect(await discover(owner.replace("returning01", "returning02"))).not.toBe(scope)
    expect(await discover(session)).toBeNull()
    const headers = {
      cookie: owner,
      "x-navlog-review-scope": scope ?? "",
      "idempotency-key": intent,
      authorization: "fake",
      "x-b4-visitor": "forged",
      "x-internal-token": "forged",
    }
    spy.mockClear()
    const get = await call(items, { headers }, query)
    expect(get.headers.get("etag")).toBe('"etag"')
    expect(spy.mock.calls[0]?.[0]).toBe(`http://127.0.0.1:3002/store/items${query}`)
    expect(upstreamHeadersOf(spy).has("idempotency-key")).toBe(false)
    spy.mockClear()
    expect(
      (
        await call(
          [...items, "approve"],
          json(approval, { ...headers, "x-navlog-review-scope": "wrong" }),
        )
      ).status,
    ).toBe(403)
    expect((await call([...items, "approve"], json(approval, headers))).status).toBe(200)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(Object.fromEntries(upstreamHeadersOf(spy))).toEqual({
      "x-internal-token": "secret",
      "x-b4-visitor": "v-returning01",
      "content-type": "application/json",
      "idempotency-key": intent,
    })
    expect(JSON.parse(String(spy.mock.calls[0]?.[1]?.body))).toEqual(approval)
  })

  test("only deletes a candidate at the inspected strong revision, including in local development", async () => {
    vi.stubEnv("B4_INTERNAL_TOKEN", "")
    const spy = vi.spyOn(global, "fetch").mockResolvedValueOnce(Response.json({}))
    const cookie = "b4_visitor=v-returning01"
    const scope =
      (await call(agent, { headers: { cookie } })).headers.get("x-navlog-review-scope") ?? ""
    const remove = () =>
      call(
        items,
        json(address, { cookie, "x-navlog-review-scope": scope, "if-match": '"etag"' }, "DELETE"),
      )
    const read = (status: string, etag: string) =>
      Response.json(
        {
          ...address,
          value: {
            status,
            id: address.key,
            namespace: address.namespace[2],
            content: "Fact",
            createdAt: "a",
            updatedAt: "b",
          },
          created_at: "a",
          updated_at: "b",
        },
        { headers: { etag } },
      )
    spy.mockClear()
    spy
      .mockResolvedValueOnce(read("active", '"etag"'))
      .mockResolvedValueOnce(read("candidate", '"stale"'))
      .mockResolvedValueOnce(read("candidate", '"etag"'))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    expect((await remove()).status).toBe(412)
    expect((await remove()).status).toBe(412)
    expect((await remove()).status).toBe(204)
    expect(spy.mock.calls.map((c) => c[1]?.method)).toEqual(["GET", "GET", "GET", "DELETE"])
    expect(new Headers(spy.mock.calls.at(-1)?.[1]?.headers).get("if-match")).toBe('"etag"')
  })
})
