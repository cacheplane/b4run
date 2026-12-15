import { expect, test } from "vitest"
import { resolveProxyTarget } from "./proxy-allowlist.js"

const BASE = "http://localhost:3002/"

test("only the Navlog agent and four review operations can reach upstream", () => {
  const allowed = new Set([
    "GET agents/%2Fnavlog%23agent",
    "GET store/items",
    "DELETE store/items",
    "POST store/items/search",
    "POST store/items/approve",
  ])
  for (const path of [
    ["agents", "/navlog#agent"],
    ["agents", "/other#agent"],
    ["store", "items"],
    ["store", "items", "search"],
    ["store", "items", "approve"],
    ["store", "namespaces"],
    ["store", "items/search"],
    ["store/items", "approve"],
    ["store", "items", ".."],
    ["runs"],
    ["threads", "t1", "state"],
    ["memory", "candidates"],
    [],
  ]) {
    for (const method of ["GET", "HEAD", "POST", "DELETE", "PUT"]) {
      const suffix = path.map(encodeURIComponent).join("/")
      expect(resolveProxyTarget(method, path, BASE)).toBe(
        allowed.has(`${method} ${suffix}`) ? BASE + suffix : null,
      )
    }
  }
})
