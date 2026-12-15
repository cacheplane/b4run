import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { sqliteMemoryStore } from "@b4run/memory"
import type { B4Agent, StoreApprovalResponse } from "@b4run/sdk/agent-protocol"
import { expect, it, vi } from "vitest"
import { startRuntimeServer } from "../src/lib/dev/runtime-server.ts"

const web = new URL("../../../examples/navlog/web/app/", import.meta.url)

// Exercise the actual consumer, including its Next proxy. An injected transport
// loses the first successful response after SQLite has committed.
it("recovers deduplication and supersession through the Navlog proxy exactly once", async () => {
  const appRoot = await mkdtemp(join(tmpdir(), "navlog-review-"))
  await mkdir(join(appRoot, "src/app/navlog"), { recursive: true })
  await writeFile(join(appRoot, "src/app/navlog/index.ts"), "export const agent={}")
  await writeFile(join(appRoot, "b4.config.ts"), "export default {}")
  await writeFile(join(appRoot, "package.json"), '{"type":"module"}')
  const memory = sqliteMemoryStore({ path: join(appRoot, "memory.sqlite") })
  const server = await startRuntimeServer({
    appRoot,
    host: "127.0.0.1",
    port: 0,
    memoryStore: async () => memory,
  })
  try {
    vi.stubEnv("B4_SERVER_URL", server.url)
    vi.stubEnv("B4_INTERNAL_TOKEN", "")
    const proxy = await import(new URL("api/b4/[...path]/route.ts", web).href)
    const { createMemoryReview, listCandidates } = await import(
      new URL("lib/memory-review-operations.ts", web).href
    )
    const saved = new Map<string, string>()
    const storage = {
      getItem: (k: string) => saved.get(k) ?? null,
      setItem: (k: string, v: string) => saved.set(k, v),
      removeItem: (k: string) => saved.delete(k),
    }
    const receipts: { replayed: boolean; action: string }[] = []
    const send = async (path: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers)
      headers.set("cookie", "b4_visitor=v-navlog-owner")
      const request = new Request(new URL(path, "http://localhost"), { ...init, headers })
      const parts = new URL(request.url).pathname.split("/").slice(3).map(decodeURIComponent)
      const response: Response = await proxy[request.method](request, {
        params: Promise.resolve({ path: parts }),
      })
      expect(response.ok, `${path} returned ${response.status}`).toBe(true)
      if (path.endsWith("/approve")) {
        const receipt = (await response.clone().json()) as StoreApprovalResponse
        receipts.push(receipt)
        if (!receipt.replayed) throw new Error("lost response")
      }
      return response
    }
    const discovery = await send("/api/b4/agents/%2Fnavlog%23agent")
    const scope = discovery.headers.get("x-navlog-review-scope")
    expect(scope).toBeTruthy()
    const agent = (await discovery.json()) as B4Agent
    const receiptRetentionMs = agent.capabilities["run.b4.store"]?.receiptRetentionMs
    expect(receiptRetentionMs).toBeGreaterThan(0)
    const reload = () => createMemoryReview({ scope, receiptRetentionMs, send, storage })
    const createdAt = "2026-10-01T00:00:00.000Z"
    const survivor = {
      id: "original",
      namespace: "route=/navlog",
      kind: "semantic" as const,
      status: "active" as const,
      content: "UTC",
      data: { subject: "pilot", predicate: "timezone", value: "UTC" },
      createdAt,
      updatedAt: createdAt,
      source: { type: "eval" as const, id: "seed" },
      tags: ["tz"],
      confidence: 1,
    }
    await memory.put(survivor)
    for (const value of ["UTC", "Pacific"]) {
      const id = `candidate/${value}`
      await memory.put({
        ...survivor,
        id,
        status: "candidate",
        content: value,
        data: { ...survivor.data, value },
      })
      const [card] = await listCandidates(undefined, send)
      expect(card.id).toBe(id)
      await expect(reload().decide(card, "approve")).rejects.toThrow("lost response")
      expect(saved.size).toBe(1)
      expect(await listCandidates(undefined, send)).toEqual([])
      const before = await memory.get(id)
      await reload().recover()
      expect(saved.size).toBe(0)
      expect(await memory.get(id)).toEqual(before)
      if (value === "UTC") {
        expect(before).toBeFalsy()
        expect(await memory.get("original")).toEqual(survivor)
      } else {
        expect(before).toMatchObject({ status: "active", supersedes: ["original"] })
        expect(await memory.get("original")).toMatchObject({ status: "superseded" })
      }
    }
    expect(receipts.map((r) => [r.action, r.replayed])).toEqual([
      ["deduped", false],
      ["deduped", true],
      ["superseded", false],
      ["superseded", true],
    ])
  } finally {
    vi.unstubAllEnvs()
    await server.close()
    await rm(appRoot, { recursive: true, force: true, maxRetries: 5 })
  }
})
