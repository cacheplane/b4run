import { createServer, type IncomingMessage, ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"

import { isRuntimeOwnedPath } from "../runtime-routes.js"
import { createRuntimeRequestListener, type StartRuntimeServerOptions } from "./runtime-server.js"

/**
 * A Node request handler, i.e. what `createServer` takes.
 *
 * The fallback may receive a `request.url` that does not parse as a URL (for
 * example `//`), since the runtime split degrades to the raw target rather
 * than rejecting it.
 */
export type ServeFallback = (
  request: IncomingMessage,
  response: ServerResponse,
) => void | Promise<void>

/**
 * A handler that runs before every request, runtime-owned or not.
 *
 * Return `true` when the guard answered the request itself (a 401, a 429, a
 * redirect) and nothing else should run. Return `false` to let the request
 * continue to the runtime or the fallback. May be async.
 *
 * A guard that writes any part of the response must return `true`. A guard
 * must not consume the request body unless it answers the request. Calling
 * `setHeader` alone and returning `false` is fine.
 */
export type ServeGuard = (
  request: IncomingMessage,
  response: ServerResponse,
) => boolean | Promise<boolean>

export interface ServeOptions extends StartRuntimeServerOptions {
  /**
   * Everything the runtime does not own.
   *
   * An app that serves its own HTTP surfaces beside the agent passes its
   * handler here — a framework handler, an Express/Hono adapter, a static file
   * server. Omitted, the runtime answers every path (and 404s what it does not
   * recognise), which is the right shape for an app that serves nothing of its
   * own.
   */
  readonly fallback?: ServeFallback
  /**
   * Runs ahead of the runtime/fallback split for every request.
   *
   * The place for what the whole process requires of a caller before any
   * route runs: an internal token the proxy in front injects, an origin
   * check, a rate limit. Health checks included — to exempt the health path,
   * compare the parsed pathname exactly
   * (`new URL(request.url ?? "/", "http://localhost").pathname === "/healthz"`),
   * never with a prefix match on the raw url: the runtime routes on the
   * normalized path, and `/healthz/../threads` normalizes to `/threads`. A guard that
   * throws answers 500 and the request goes no further.
   */
  readonly guard?: ServeGuard
  /**
   * Handle SIGINT and SIGTERM by running the ordered shutdown. Defaults to
   * `true`: this is an entry point, not a component embedded in a larger host.
   * A host that owns signals passes `false` and calls `close()` itself.
   */
  readonly installSignalHandlers?: boolean
  /** Called once with the listening URL. Defaults to a `console.log` line. */
  readonly onListening?: (url: string) => void
}

export interface ServeHandle {
  readonly url: string
  readonly close: () => Promise<void>
}

/** The three shutdown steps, in the one order that is not subtly wrong. */
export interface ServeShutdownTargets {
  /**
   * Stop accepting new connections. Returns the promise that settles when the
   * server has fully closed — which it does not do until its sockets are gone,
   * so it is awaited LAST rather than here.
   */
  readonly stopAccepting: () => Promise<void>
  /** Abort and drain in-flight runs, then release the runtime's resources. */
  readonly closeRuntime: () => Promise<void>
  /** Drop idle keep-alive sockets, which nothing else will close. */
  readonly dropConnections: () => void
}

/**
 * Shut a composed server down in the order that actually terminates.
 *
 * 1. Stop accepting, so no new request joins the set being drained.
 * 2. Close the runtime, so in-flight runs abort and streams finish.
 * 3. Drop the remaining keep-alive sockets, which are idle and would otherwise
 *    hold the server open until the client wanders off.
 *
 * Awaiting the server's close BEFORE step 3 deadlocks, and dropping
 * connections BEFORE step 2 cuts a streaming response off mid-flight — both
 * are what every hand-written dev entry point has to rediscover.
 */
export async function shutdownServe(targets: ServeShutdownTargets): Promise<void> {
  const serverClosed = targets.stopAccepting()
  await targets.closeRuntime()
  targets.dropConnections()
  await serverClosed
}

/**
 * Serve the B4.run runtime and an application's own routes from one port.
 *
 * The runtime's surfaces are B4's to know, not the app's: `serve` routes them
 * from the single definition in `lib/runtime-routes.ts` — the same one the
 * Vercel target's route table is built from — and hands every other request to
 * `fallback`. A host that hand-writes that split drifts the moment the runtime
 * grows a surface, serving 404s (or, behind a SPA fallback, HTML) for
 * endpoints B4 provides.
 *
 * Every other option is `startRuntimeServer`'s, passed through untouched.
 */
export async function serve(options: ServeOptions): Promise<ServeHandle> {
  const {
    fallback,
    guard,
    installSignalHandlers = true,
    onListening = defaultOnListening,
    ...runtimeOptions
  } = options

  const runtime = await createRuntimeRequestListener({
    ...runtimeOptions,
    websocket: runtimeOptions.websocket ?? true,
  })

  const dispatch = (request: IncomingMessage, response: ServerResponse): void => {
    if (fallback === undefined || isRuntimeOwnedPath(pathnameOf(request.url))) {
      runtime.listener(request, response)
      return
    }
    void Promise.resolve()
      .then(() => fallback(request, response))
      .catch((error: unknown) => {
        failRequest(response, error, "Request handler failed")
      })
  }

  // A request waiting in the guard is not counted as active in the runtime, so
  // a close() during the wait is not drained; runtime-owned paths then answer
  // the closed-runtime response.
  const server = createServer((request, response) => {
    if (guard === undefined) {
      dispatch(request, response)
      return
    }
    void Promise.resolve()
      .then(() => guard(request, response))
      .then((handled) => {
        if (!handled && response.headersSent && !response.writableEnded) {
          // A guard that wrote headers and returned false is misuse; fail it
          // loudly rather than leave the request hanging.
          response.destroy()
          return
        }
        if (handled || response.destroyed || response.writableEnded || response.headersSent) return
        dispatch(request, response)
      })
      .catch((error: unknown) => {
        failRequest(response, error, "Request guard failed")
      })
  })

  // Node bypasses the request listener for upgrades. Apply the same guard
  // before handing a socket to the protocol adapter, including async guards.
  server.on("upgrade", (request, socket, head) => {
    if (!guard) return runtime.upgrade(request, socket, head)
    const response = new ServerResponse(request)
    response.shouldKeepAlive = false
    response.assignSocket(request.socket)
    response.once("finish", () => socket.end())
    const stop = () => socket.destroy()
    socket.once("error", stop)
    runtime.shutdownController.signal.addEventListener("abort", stop, { once: true })
    void Promise.resolve()
      .then(() => guard(request, response))
      .then((handled) => {
        if (handled || response.writableEnded || response.destroyed) return
        if (response.headersSent) return response.destroy()
        response.detachSocket(request.socket)
        socket.off("error", stop)
        runtime.upgrade(request, socket, head)
      })
      .catch((error) => failRequest(response, error, "Request guard failed"))
      .finally(() => {
        runtime.shutdownController.signal.removeEventListener("abort", stop)
      })
  })

  try {
    await listen(server, options.host, options.port)
  } catch (error) {
    await runtime.close()
    throw error
  }

  const address = server.address()
  if (!address || typeof address === "string") {
    await runtime.close()
    throw new Error("Runtime server did not bind to a TCP address")
  }

  const url = `http://${toUrlHost(options.host)}:${(address as AddressInfo).port}`
  onListening(url)

  let closing: Promise<void> | undefined

  const close = (): Promise<void> => {
    closing ??= (async () => {
      process.off("SIGINT", onSignal)
      process.off("SIGTERM", onSignal)
      await shutdownServe({
        closeRuntime: runtime.close,
        dropConnections: () => server.closeAllConnections(),
        stopAccepting: () =>
          new Promise<void>((resolve, reject) => {
            // An already-closed server reports ERR_SERVER_NOT_RUNNING; close()
            // is idempotent, so that is a no-op rather than a rejection.
            server.close((error) => (error ? reject(error) : resolve()))
          }).catch(() => undefined),
      })
    })()
    return closing
  }

  const onSignal = (): void => {
    void close()
  }

  if (installSignalHandlers) {
    process.once("SIGINT", onSignal)
    process.once("SIGTERM", onSignal)
  }

  return { close, url }
}

function defaultOnListening(url: string): void {
  console.log(`B4.run runtime listening on ${url}`)
}

/** The request's pathname, with the query string and any absolute-form host removed. */
function pathnameOf(requestUrl: string | undefined): string {
  const raw = requestUrl ?? "/"
  try {
    return new URL(raw, "http://localhost").pathname
  } catch {
    // e.g. `//`, which Node accepts as a request target but URL rejects.
    const query = raw.indexOf("?")
    return query === -1 ? raw : raw.slice(0, query)
  }
}

function failRequest(response: ServerResponse, error: unknown, message: string): void {
  console.error(error instanceof Error ? error.stack : error)
  if (response.headersSent) {
    // The handler already committed to a status; the only honest signal left
    // is a truncated body.
    response.destroy()
    return
  }
  response.writeHead(500, { "content-type": "application/json" })
  response.end(JSON.stringify({ error: message }))
}

/**
 * Map a bind host to a dialable URL host — the same mapping
 * `startRuntimeServer` reports, so both entry points name a URL that resolves.
 */
function toUrlHost(host: string | undefined): string {
  const resolved = host ?? "127.0.0.1"
  if (resolved === "0.0.0.0") return "127.0.0.1"
  if (resolved === "::") return "[::1]"
  if (resolved.includes(":") && !resolved.startsWith("[")) return `[${resolved}]`
  return resolved
}

async function listen(
  server: ReturnType<typeof createServer>,
  host?: string,
  port?: number,
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(port ?? 0, host ?? "127.0.0.1", () => {
      server.off("error", reject)
      resolve()
    })
  })
}
