import { nativeThreadUUID } from "@b4run/ag-ui/view"
import { afterEach, describe, expect, test, vi } from "vitest"
import { GET } from "./route"

function call(id: string): Promise<Response> {
  return GET(new Request(`http://localhost/api/threads/${encodeURIComponent(id)}`), {
    params: Promise.resolve({ id }),
  })
}

describe("thread access route", () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  test("204 for a thread the server serves, with no body", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json({ thread_id: "t-1", values: { secret: true } }))

    const id = "4c8e6b9b-d612-4352-9a1b-e71b3260433f"
    const response = await call(id)

    expect(response.status).toBe(204)
    expect(await response.text()).toBe("")
    expect(response.headers.get("cache-control")).toBe("no-store")
    const [url, init] = fetchMock.mock.calls[0] ?? []
    expect(new URL(String(url)).pathname).toBe(`/threads/${id}`)
    expect(new Headers(init?.headers).get("b4-native-thread-id")).toBe(id)
    expect(new Headers(init?.headers).get("b4-native-agent-id")).toBe("%2Fnavlog%23agent")
    expect(new Headers(init?.headers).get("x-b4-visitor")).toMatch(/^v-/)
  })

  test("404 for a thread the server refuses or does not know", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("not found", { status: 404 }))

    const response = await call("t-other")

    expect(response.status).toBe(404)
    expect(await response.text()).toBe("")
  })

  test("uses a UUID path and carries the original id only in the native selector", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null))

    await call("../memory/candidates")

    const [url, init] = fetchMock.mock.calls[0] ?? []
    const alias = await nativeThreadUUID("../memory/candidates")
    expect(new URL(String(url)).pathname).toBe(`/threads/${alias}`)
    expect(new Headers(init?.headers).get("b4-native-thread-id")).toBe("..%2Fmemory%2Fcandidates")
  })

  test("502 when the server is unreachable", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("fetch failed"))

    expect((await call("t-1")).status).toBe(502)
  })
})
