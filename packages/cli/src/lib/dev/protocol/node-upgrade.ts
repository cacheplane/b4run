import { type IncomingMessage, STATUS_CODES } from "node:http"
import type { Duplex } from "node:stream"
import WebSocket, { WebSocketServer } from "ws"
import { defaultProtocolLimits } from "../../runtime/protocol-limits.js"
import { createProtocolThreadReader } from "../../runtime/thread-resources.js"
import { requestPrincipal, setRequestPrincipal } from "../auth.js"
import { corsResponseHeaders } from "../cors.js"
import { toWebRequest } from "../node-web-adapter.js"
import type { RuntimeFetchHandler } from "../runtime-fetch-core.js"
import { ProtocolError, protocolAspError, protocolErrorResponse } from "./errors.js"
import { bindProtocolBody, requireNoQuery } from "./http.js"
import { canonicalProtocolId, protocolRecord } from "./metadata.js"
import { bindRequestGeneration } from "./request-generation.js"
import { dispatchCommand } from "./routes-commands.js"
import { reserveViewer } from "./routes-stream.js"
import type { ProtocolServices } from "./services.js"
import { socketSubscriptions } from "./socket-subscriptions.js"
import { parseProtocolJson } from "./validate.js"

type Binding = NonNullable<RuntimeFetchHandler["websocket"]>

/** Fail a handshake with an ordinary HTTP error before giving the socket to ws. */
async function writeUpgradeResponse(socket: Duplex, response: Response) {
  const body = Buffer.from(await response.arrayBuffer())
  const lines = [
    `HTTP/1.1 ${response.status} ${STATUS_CODES[response.status]}`,
    "Connection: close",
    "Cache-Control: no-store",
    "Content-Type: application/json",
    `Content-Length: ${body.byteLength}`,
  ]
  if (response.status === 429) lines.push("Retry-After: 1")
  socket.write(`${lines.join("\r\n")}\r\n\r\n`)
  socket.end(body)
}

async function authenticate(binding: Binding, request: Request) {
  const auth = await binding.resolve?.(request)
  if (auth?.kind === "reject")
    throw new ProtocolError(auth.status === 403 ? "permission_denied" : "auth_required")
  setRequestPrincipal(request, auth?.kind === "principal" ? auth.principal : undefined)
}

/** Serialize command handling with observer pulls, never with the producer.
 * One outstanding write and a bounded input queue cap memory even when the
 * peer stops reading or sends commands faster than storage can admit them. */
async function session(
  socket: WebSocket,
  binding: Binding,
  service: ProtocolServices,
  initial: Request,
  threadId: string,
  generation: string,
) {
  const { viewer, requestBytes } = service.protocolLimits ?? defaultProtocolLimits
  const subscriptions = socketSubscriptions(service, initial, threadId, generation)
  const inbox: Buffer[] = []
  let bytes = 0
  let wake: (() => void) | undefined
  const closed = () => socket.readyState !== WebSocket.OPEN || initial.signal.aborted
  const close = (code: number) => {
    socket.close(code)
    setTimeout(() => socket.terminate(), 1000).unref()
    wake?.()
  }
  socket.on("error", () => socket.terminate())
  socket.on("close", () => wake?.())
  socket.on("message", (data, binary) => {
    if (binary || !Buffer.isBuffer(data)) return close(1003)
    if (closed()) return
    bytes += data.length
    if (data.length > requestBytes) return close(1009)
    if (bytes > Math.max(viewer.bytes, requestBytes) || inbox.length >= Math.min(64, viewer.events))
      return close(1013)
    inbox.push(data)
    wake?.()
  })
  const send = async (message: unknown) => {
    if (closed()) return
    const frame = JSON.stringify(message)
    if (Buffer.byteLength(frame) + socket.bufferedAmount > viewer.bytes) return close(1013)
    await new Promise<void>((resolve, reject) => {
      const deadline = setTimeout(() => close(1013), 30000)
      socket.send(frame, (error) => {
        clearTimeout(deadline)
        if (error) reject(error)
        else resolve()
      })
    })
  }
  const authorize = async (request: Request) => {
    request.signal.throwIfAborted()
    await authenticate(binding, request)
    bindRequestGeneration(request, { threadId, generation })
    if (requestPrincipal(request)?.id !== requestPrincipal(initial)?.id)
      throw new ProtocolError("permission_denied")
    request.signal.throwIfAborted()
  }
  // Socket writes must pass the same method/path policy as an HTTP command.
  // The opening GET only authorized the connection and Thread observation.
  const commandUrl = new URL(`/threads/${threadId}/commands`, initial.url)
  const commandHeaders = new Headers(initial.headers)
  for (const key of [...commandHeaders.keys()]) {
    if (key === "connection" || key === "upgrade" || key.startsWith("sec-websocket-"))
      commandHeaders.delete(key)
  }
  commandHeaders.set("content-type", "application/json")
  const commandRequest = async () => {
    const request = new Request(commandUrl, {
      method: "POST",
      headers: commandHeaders,
      signal: initial.signal,
    })
    await authorize(request)
    return request
  }
  const command = async (data: Buffer) => {
    let id: number | null = null
    try {
      const body = protocolRecord(parseProtocolJson(data.toString("utf8")))
      if (typeof body.id === "number" && Number.isSafeInteger(body.id) && body.id >= 0) id = body.id
      const request = await commandRequest()
      bindProtocolBody(request, body)
      await subscriptions.check(request, "thread.stream")
      const response = await dispatchCommand(service, request, threadId, body, (cmd) =>
        subscriptions.command(request, cmd),
      )
      await send(response)
      const snapshot = subscriptions.baseline()
      if (snapshot) await send(snapshot)
    } catch (error) {
      await send(protocolAspError(error, id))
    }
  }
  try {
    while (!closed()) {
      const data = inbox.shift()
      if (data) {
        bytes -= data.length
        await command(data)
        continue
      }
      if (subscriptions.active) {
        const request = new Request(initial)
        await authorize(request)
        const event = await subscriptions.next(request, commandRequest)
        if (event) {
          await send(event)
          continue
        }
      }
      if (closed() || inbox.length) continue
      await new Promise<void>((resolve) => {
        const timer = subscriptions.active ? setTimeout(() => wake?.(), 200) : undefined
        wake = () => {
          clearTimeout(timer)
          wake = undefined
          resolve()
        }
      })
    }
  } catch (error) {
    try {
      await send(protocolAspError(error, null))
    } finally {
      close(error instanceof ProtocolError && error.code === "capacity_exceeded" ? 1013 : 1008)
    }
  }
}

export function createNodeUpgrade(core: RuntimeFetchHandler) {
  const server = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false,
    maxPayload: core.websocket?.requestBytes ?? defaultProtocolLimits.requestBytes,
  })
  const pending = new Set<Duplex>()
  core.shutdownController.signal.addEventListener(
    "abort",
    () => {
      for (const socket of pending) socket.destroy()
      for (const socket of server.clients) socket.terminate()
      server.close()
    },
    { once: true },
  )

  return (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (!core.state.acceptingRequests) {
      socket.destroy()
      return
    }
    const disconnect = new AbortController()
    const onError = () => socket.destroy()
    pending.add(socket)
    socket.once("error", onError)
    socket.once("close", () => disconnect.abort())
    const deadline = setTimeout(() => socket.destroy(), 30000)
    core.state.activeRequests++
    void (async () => {
      const binding = core.websocket
      if (!binding) throw new ProtocolError("not_supported")
      const request = toWebRequest(req, undefined, disconnect.signal)
      const url = new URL(request.url)
      const match = /^\/threads\/([^/]+)\/stream$/.exec(url.pathname)
      if (!match || request.method !== "GET") throw new ProtocolError("not_found")
      requireNoQuery(url)
      const threadId = canonicalProtocolId(match[1])
      // Unlike Fetch, the browser will deliver socket data without enforcing
      // CORS. Do not expose credentialed handshakes to an arbitrary origin.
      const origin = request.headers.get("origin")
      if (
        origin &&
        origin !== url.origin &&
        !(binding.cors?.credentials && corsResponseHeaders(binding.cors, request))
      )
        throw new ProtocolError("permission_denied")
      await authenticate(binding, request)
      request.signal.throwIfAborted()
      const service = await binding.services()
      request.signal.throwIfAborted()
      if (!service.historyKey || !service.backgroundRuns) throw new ProtocolError("not_supported")
      const generation = await createProtocolThreadReader(service)(
        request,
        threadId,
        "thread.stream",
        async (_, cut) => cut.scope.generation,
      )
      reserveViewer(service, threadId, request.signal)
      if (!core.state.acceptingRequests || socket.destroyed) return
      let active: Promise<void> | undefined
      server.handleUpgrade(req, socket, head, (ws) => {
        pending.delete(socket)
        clearTimeout(deadline)
        socket.off("error", onError)
        active = session(ws, binding, service, request, threadId, generation)
      })
      await active
    })()
      .catch(async (error) => {
        if (socket.destroyed) return
        if (!pending.has(socket)) return socket.destroy()
        await writeUpgradeResponse(socket, protocolErrorResponse(error))
      })
      .catch(() => socket.destroy())
      .finally(() => {
        pending.delete(socket)
        clearTimeout(deadline)
        disconnect.abort()
        core.state.activeRequests--
      })
  }
}
