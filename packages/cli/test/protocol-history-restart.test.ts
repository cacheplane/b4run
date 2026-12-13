import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { B4ThreadState } from "@b4run/sdk/agent-protocol"
import { expect, it } from "vitest"
import { startRuntimeServer } from "../src/lib/dev/runtime-server.ts"

it("authenticates a frozen history page after a cold start on the same installation", async () => {
  const appRoot = await mkdtemp(join(import.meta.dirname, "../.protocol-history-"))
  const boot = () => startRuntimeServer({ appRoot, port: 0, host: "127.0.0.1" })
  const id = crypto.randomUUID()
  const path = "/threads/" + id
  let server: Awaited<ReturnType<typeof boot>> | undefined
  try {
    await writeFile(join(appRoot, "package.json"), '{"type":"module"}')
    await writeFile(join(appRoot, "b4.config.ts"), "export default {}")
    const route = join(appRoot, "src/app/chat")
    await mkdir(route, { recursive: true })
    await writeFile(
      join(route, "index.ts"),
      'import {agent} from "@b4run/sdk"; export default agent({model:"gpt-5-mini",systemPrompt:"Local chat."})',
    )
    server = await boot()
    async function write(method: "PATCH" | "POST", target: string, body: unknown) {
      if (!server) throw new Error("Server closed")
      const response = await fetch(server.url + target, {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      })
      expect(response.status).toBe(200)
      await response.json()
    }
    await write("POST", "/threads", { thread_id: id })
    for (const content of ["first", "second"]) {
      await write("PATCH", path, { messages: [{ id: "one", role: "user", content }] })
    }
    const first = await fetch(server.url + path + "/history?limit=1")
    const [head] = (await first.json()) as B4ThreadState[]
    const history = head?.metadata.b4.history
    if (!history?.nextBefore) throw new Error("Expected signed history cursor")
    await server.close()
    server = undefined
    server = await boot()
    const url = server.url + path + "/history?before=" + encodeURIComponent(history.nextBefore)
    const page = await fetch(url)
    expect(page.status).toBe(200)
    expect(await page.json()).toMatchObject([
      {
        messages: [{ id: "one", content: "first" }],
        metadata: { b4: { history: { complete: true, anchor: history.anchor, nextBefore: null } } },
      },
    ])
    const tampered = url.slice(0, -1) + (url.endsWith("0") ? "1" : "0")
    expect((await fetch(tampered)).status).toBe(409)
  } finally {
    await server?.close()
    await rm(appRoot, { force: true, recursive: true, maxRetries: 5 })
  }
}, 30000)
