import type { StoreApprovalRequest } from "@b4run/sdk/agent-protocol"
import { expect } from "vitest"

/** Exercise the same review protocol over a real server or the Fetch entry. */
export function memoryReview({
  base = "http://localhost",
  user,
  send = fetch,
}: {
  base?: string
  user?: string
  send?: (request: Request) => Promise<Response>
}) {
  const headers = new Headers({ "content-type": "application/json" })
  if (user) headers.set("x-user", user)

  return {
    candidates() {
      return send(
        new Request(new URL("/store/items/search", base), {
          method: "POST",
          headers,
          body: JSON.stringify({
            namespace_prefix: ["b4", "memory"],
            filter: { status: "candidate" },
          }),
        }),
      )
    },
    async inspect(scope: string, key: string): Promise<StoreApprovalRequest> {
      const namespace = ["b4", "memory", scope]
      const url = new URL("/store/items", base)
      for (const part of namespace) url.searchParams.append("namespace", part)
      url.searchParams.set("key", key)
      const response = await send(new Request(url, { headers }))
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ namespace, key })
      const revision = response.headers.get("etag")
      if (!revision) throw new Error("Missing memory Item ETag")
      expect(revision).toMatch(/^"[^"]+"$/)
      return { namespace, key, if_revision: revision }
    },
    approve(review: StoreApprovalRequest) {
      return send(
        new Request(new URL("/store/items/approve", base), {
          method: "POST",
          headers,
          body: JSON.stringify(review),
        }),
      )
    },
    remove({
      namespace,
      key,
      if_revision,
    }: Omit<StoreApprovalRequest, "if_revision"> & { if_revision?: string }) {
      const conditional = new Headers(headers)
      if (if_revision !== undefined) conditional.set("if-match", if_revision)
      return send(
        new Request(new URL("/store/items", base), {
          method: "DELETE",
          headers: conditional,
          body: JSON.stringify({ namespace, key }),
        }),
      )
    },
  }
}
