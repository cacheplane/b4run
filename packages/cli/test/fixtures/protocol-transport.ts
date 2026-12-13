import { createServer } from "node:http"
import { agentBackendAdapter } from "@b4run/langchain/internal/runtime"
import { setRequestPrincipal } from "../../src/lib/dev/auth.ts"
import { toWebRequest, writeNodeResponse } from "../../src/lib/dev/node-web-adapter.ts"
import { protocolErrorResponse } from "../../src/lib/dev/protocol/errors.ts"
import { handleCommandRoutes } from "../../src/lib/dev/protocol/routes-commands.ts"
import {
  drainProtocolStreams,
  handleStreamRoutes,
  type ProtocolStreamService,
} from "../../src/lib/dev/protocol/routes-stream.ts"
import { createInputService } from "../../src/lib/runtime/inputs.ts"
import { createPermissionService } from "../../src/lib/runtime/permissions.ts"
import { fixture, threadId } from "./protocol-admission.ts"

type Json = ReturnType<typeof JSON.parse>
interface ProtocolTransport {
  f: Awaited<ReturnType<typeof fixture>>
  service: import("../../src/lib/dev/protocol/routes-commands.ts").ProtocolCommandService
  stream: ProtocolStreamService
  handle(request: Request): Promise<Response>
  post(name: string, value: unknown, signal?: AbortSignal): Promise<Response>
  command(method: string, params: unknown, extra?: object): Promise<Json>
  start(input: unknown, submissionId?: string): Promise<Json>
  shutdown: AbortController
  listen(): Promise<string>
  close(): Promise<void>
}
export async function protocolTransport(
  options: Partial<ProtocolStreamService> = {},
): Promise<ProtocolTransport> {
  const f = await fixture()
  const service = {
    ...f.authority,
    admission: f.service,
    permissions: createPermissionService({ ...f.authority, grants: "required" }),
    inputs: createInputService({
      ...f.authority,
      resolveTarget: async ({ run }) => ({
        adapter: agentBackendAdapter,
        agentId: run.run.agent_id ?? "/chat#agent",
        namespaceGeneration: run.run.run_id,
        systemInjection: false,
      }),
    }),
    backgroundRuns: true,
  }
  const shutdown = new AbortController()
  const stream = { ...f.authority, shutdown: shutdown.signal, ...options }
  async function handle(request: Request) {
    setRequestPrincipal(request, { id: "alice" })
    try {
      const url = new URL(request.url)
      return (
        (await handleCommandRoutes(request, url, service)) ??
        (await handleStreamRoutes(request, url, stream)) ??
        new Response(null, { status: 404 })
      )
    } catch (error) {
      return protocolErrorResponse(error)
    }
  }
  const server = createServer(async (req, res) => {
    await writeNodeResponse(res, await handle(toWebRequest(req, res)))
  })
  const post = (name: string, value: unknown, signal?: AbortSignal) =>
    handle(
      new Request(`http://local/threads/${threadId}/${name}`, {
        method: "POST",
        body: JSON.stringify(value),
        ...(signal ? { signal } : {}),
      }),
    )
  async function command(method: string, params: unknown, extra = {}) {
    const response = await post("commands", { id: 1, method, params, ...extra })
    if (response.status !== 200) throw new Error(`HTTP ${response.status}`)
    return JSON.parse(await response.text())
  }
  const start = (input: unknown, submissionId: string = crypto.randomUUID()) =>
    command("run.start", {
      assistantId: "/chat#agent",
      input,
      metadata: { b4: { v: 1, submissionId } },
    })
  return {
    f,
    service,
    stream,
    handle,
    post,
    command,
    start,
    shutdown,
    async listen() {
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      const address = server.address()
      if (!address || typeof address === "string") throw new Error("No listener")
      return `http://127.0.0.1:${address.port}/threads/${threadId}`
    },
    async close() {
      shutdown.abort()
      if (server.listening) {
        server.closeAllConnections()
        await new Promise<void>((resolve) => server.close(() => resolve()))
      }
      await drainProtocolStreams(stream.storage)
      await f.close()
    },
  }
}
