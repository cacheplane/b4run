import { describe, expect, it } from "vitest"
import { resolveRouteAddress, routeAddress } from "../src/lib/runtime/route-identity.ts"

const route = (id: string, kind: "agent" | "workflow" = "agent") => ({
  id,
  kind,
  routeId: id,
  assistantId: `${id}#${kind}`,
})
const routes = [
  route("/support/[tenant]"),
  route("/support/internal", "workflow"),
  route("/[area]/reports"),
  route("/support/[tenant]/threads/[thread]"),
  route("/files/[...path]"),
]
const params = (id: string) => resolveRouteAddress(routes, id)?.params

describe("resolveRouteAddress", () => {
  it("gives a registered id no params", () => {
    const entry = resolveRouteAddress(routes, "/support/[tenant]#agent")
    expect(entry?.routeId).toBe("/support/[tenant]")
    expect(entry).not.toHaveProperty("params")
  })

  it("reads every dynamic segment of a filled-in address, and keeps the address", () => {
    expect(resolveRouteAddress(routes, "/support/acme#agent")).toMatchObject({
      assistantId: "/support/acme#agent",
      routeId: "/support/[tenant]",
      params: { tenant: "acme" },
    })
    expect(params("/support/a%2Fb%23c/threads/7#agent")).toEqual({ tenant: "a/b#c", thread: "7" })
  })

  it("prefers static segments, leftmost first, whatever the kinds", () => {
    expect(params("/support/reports#agent")).toEqual({ tenant: "reports" })
    // `/support/internal` is a workflow. Its path is not a tenant of the agent.
    expect(resolveRouteAddress(routes, "/support/internal#agent")).toBeNull()
    expect(params("/support/internal#workflow")).toBeUndefined()
  })

  it.each([
    "/support/#agent",
    "/support/..#agent",
    "/support/%61cme#agent",
    "/support/%zz#agent",
    "/support/[other]#agent",
    "/support/[tenant]/threads/7#agent",
    "/support/acme#workflow",
    "/support/acme",
    "/files/a#agent",
    "/support/a%0Ab#agent",
    "/support/a%00#agent",
    "/support/%E2%80%AEacme#agent",
    `/support/${"a".repeat(257)}#agent`,
  ])("refuses %s", (id) => {
    expect(resolveRouteAddress(routes, id)).toBeNull()
  })

  it("keeps case, and the two spellings of an accent, apart", () => {
    expect(params("/support/Acme#agent")).toEqual({ tenant: "Acme" })
    expect(params(`/support/${encodeURIComponent("caf\u00e9")}#agent`)).not.toEqual(
      params(`/support/${encodeURIComponent("cafe\u0301")}#agent`),
    )
    expect(params(`/support/${"a".repeat(256)}#agent`)?.tenant).toHaveLength(256)
  })

  it("refuses an address two routes match equally", () => {
    const pair = [route("/a/[x]"), route("/a/[y]")]
    expect(resolveRouteAddress(pair, "/a/1#agent")).toBeNull()
  })
})

describe("routeAddress", () => {
  it("fills in a route only when the params cover it and lead back to it", () => {
    const child = route("/support/[tenant]/threads/[thread]")
    expect(routeAddress(child, { tenant: "a/b", thread: "7" }, routes)).toBe(
      "/support/a%2Fb/threads/7#agent",
    )
    expect(routeAddress(child, { tenant: "acme" }, routes)).toBe(child.assistantId)
    expect(routeAddress(route("/support/[tenant]"), { tenant: "internal" }, routes)).toBe(
      "/support/[tenant]#agent",
    )
  })
})
