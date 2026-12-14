import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import type { ThreadAccessPolicy, ThreadOperation } from "@b4run/sdk"
import { afterEach, describe, expect, it } from "vitest"

import { buildRouteTable } from "../src/lib/dev/runtime-fetch-core.js"
import { createRuntimeFetchHandler } from "../src/lib/dev/runtime-fetch-handler.js"

const cleanup: Array<() => Promise<void> | void> = []

afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn()
})

function routeKey(method: string, pattern: RegExp): string {
  return `${method} ${pattern.source}`
}

// The standard protocol router is exercised below. This table covers the
// remaining native routes, including AG-UI where the Thread is in the body.
const GATED = [
  routeKey("POST", /^\/agui\/(?<routeId>[^/?#]+)(?:\?.*)?$/),
  routeKey("POST", /^\/threads\/(?<thread_id>[^/?#]+)\/workspace\/inspect(?:\?.*)?$/),
  routeKey("PUT", /^\/workspace\/sources\/(?<digest>[^/?#]+)(?:\?.*)?$/),
]

const EXEMPT = [
  routeKey("GET", /^\/healthz(?:\?.*)?$/),
  routeKey("GET", /^\/readyz(?:\?.*)?$/),
  routeKey("GET", /^\/memory\/candidates(?:\?.*)?$/),
  routeKey("POST", /^\/memory\/candidates\/(?<id>[^/?#]+)\/approve(?:\?.*)?$/),
  routeKey("POST", /^\/memory\/candidates\/(?<id>[^/?#]+)\/reject(?:\?.*)?$/),
]

it("classifies every native route by method and pattern", () => {
  const routes = buildRouteTable({} as unknown as Parameters<typeof buildRouteTable>[0])
  const actual = routes.map(({ method, pattern }) => routeKey(method, pattern))
  expect(actual.sort()).toEqual([...GATED, ...EXEMPT].sort())
  expect(new Set(actual).size).toBe(actual.length)
})

describe("emitted thread operations", () => {
  it("gates every standard Thread resource and each side of a copy", async () => {
    const emitted: ThreadOperation[] = []
    const policy: ThreadAccessPolicy = {
      fallback: (req) => {
        emitted.push(req.operation)
        return { decision: "allow" }
      },
    }
    const appRoot = await mkdtemp(join(tmpdir(), "b4-thread-access-coverage-"))
    cleanup.push(() => rm(appRoot, { force: true, recursive: true }))
    for (const [relativePath, source] of Object.entries({
      "b4.config.ts": "export default {}\n",
      "package.json": '{ "name": "coverage-fixture", "type": "module" }\n',
      "src/app/hello/index.ts": "export const graph = async () => ({ ok: true })\n",
    })) {
      const filePath = join(appRoot, relativePath)
      await mkdir(dirname(filePath), { recursive: true })
      await writeFile(filePath, source, "utf8")
    }
    const handler = await createRuntimeFetchHandler({ appRoot, threadAccess: policy })
    cleanup.push(() => handler.close())

    const id = crypto.randomUUID()
    const path = `/threads/${id}`
    const call = async (method: string, route: string, payload?: unknown) => {
      const response = await handler.fetch(
        new Request(new URL(route, "http://localhost"), {
          method,
          ...(payload === undefined
            ? {}
            : { body: JSON.stringify(payload), headers: { "content-type": "application/json" } }),
        }),
      )
      expect(response.status, await response.text()).toBe(method === "DELETE" ? 204 : 200)
    }
    await call("POST", "/threads", { thread_id: id })
    await call("GET", path)
    await call("GET", path + "/history")
    await call("POST", "/threads/search", {})
    await call("PATCH", path, { metadata: { title: "title" } })
    await call("POST", path + "/copy")
    await call("DELETE", path)
    expect(new Set(emitted)).toEqual(
      new Set([
        "thread.create",
        "thread.get",
        "thread.history",
        "thread.search",
        "thread.patch",
        "thread.copy.source",
        "thread.copy.destination",
        "thread.delete",
      ]),
    )
  })
})
