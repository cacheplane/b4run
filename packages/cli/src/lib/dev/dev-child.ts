import type { ChildProcess } from "node:child_process"
import { spawn } from "node:child_process"
import { access, writeFile } from "node:fs/promises"
import { resolve } from "node:path"

import type { Command } from "commander"

import { CliError, formatErrorMessage } from "../output.js"
import { setDevRunListener } from "../signals/dev-run-notifier.js"
import type { RouteKind } from "../signals/events.js"
import { DEV_CHILD_RESTART_ENV } from "./dev-child-env.js"
import { startRuntimeServer } from "./runtime-server.js"

interface DevChildCommandOptions {
  readonly appRoot: string
  readonly port: string
}

export interface SpawnDevChildOptions {
  readonly appRoot: string
  readonly port: number
  /** This child replaces one that was already serving, so boot notices may be brief. */
  readonly restart?: boolean
  /**
   * Sink for the child's stdout, verbatim (chunks carry their own newlines).
   *
   * The runtime runs in this child, so everything it prints — including the
   * thread-access boot line, the only signal that an app's policy stopped
   * binding — reaches the operator through here or not at all.
   *
   * The pipe is drained whether or not this is supplied: an unread `pipe`
   * stdio fills its buffer and then blocks the child on its next write.
   */
  readonly onStdout?: (chunk: string) => void
  /**
   * The child's stderr once it is ready, and on becoming ready whatever it
   * wrote while starting. A child that fails to start is not forwarded: its
   * stderr is the startup error, reported once by the session.
   */
  readonly onStderr?: (chunk: string) => void
  /** Called with the route kind each time the child reports a finished AG-UI run. */
  readonly onRunFinished?: (routeKind: RouteKind) => void
}

export class DevChildStartupError extends Error {
  readonly code: string | undefined

  constructor(message: string, code?: string) {
    super(message)
    this.code = code
    this.name = "DevChildStartupError"
  }
}

interface DevChildReadyMessage {
  readonly type: "ready"
  readonly url: string
}

interface DevChildStartupErrorMessage {
  readonly code?: string
  readonly message: string
  readonly type: "startup-error"
}

export interface DevChildRunFinishedMessage {
  readonly type: "run-finished"
  readonly routeKind: RouteKind
}

const ROUTE_KINDS: ReadonlySet<string> = new Set<RouteKind>(["agent", "chain", "graph", "workflow"])

/** A `run-finished` message whose `routeKind` is one of the four route kinds. */
export function isDevChildRunFinishedMessage(value: unknown): value is DevChildRunFinishedMessage {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    value.type === "run-finished" &&
    "routeKind" in value &&
    typeof value.routeKind === "string" &&
    ROUTE_KINDS.has(value.routeKind)
  )
}

type DevChildMessage =
  | DevChildReadyMessage
  | DevChildRunFinishedMessage
  | DevChildStartupErrorMessage

export interface SpawnedDevChild {
  readonly stderr: () => string
  readonly stop: (timeoutMs: number) => Promise<{ readonly forced: boolean }>
  readonly waitForReady: () => Promise<string>
  readonly waitForUnexpectedExit: () => Promise<number | null>
}

/** How long the dev parent waits after SIGTERM before it kills the child. The
 * child inherits the same environment and sizes its own drain from it. */
export function readDevShutdownTimeoutMs(): number {
  return readIntFromEnv("B4_DEV_SHUTDOWN_TIMEOUT_MS", 1_000)
}

export function registerDevChildCommand(program: Command): void {
  program
    .command("__dev-child")
    .requiredOption("--app-root <path>")
    .requiredOption("--port <number>")
    .action(async (options: DevChildCommandOptions) => {
      await runDevChildCommand(options)
    })
}

export async function runDevChildCommand(options: DevChildCommandOptions): Promise<void> {
  const port = Number(options.port)

  if (!Number.isInteger(port) || port <= 0) {
    throw new CliError(`Invalid dev child port: ${options.port}`, 1)
  }

  const startupDelayMs = readIntFromEnv("B4_DEV_CHILD_STARTUP_DELAY_MS", 0)

  if (startupDelayMs > 0) {
    await delay(startupDelayMs)
  }

  const childTestMode = process.env.B4_DEV_CHILD_TEST_MODE
  const pidPath = process.env.B4_DEV_CHILD_PID_PATH

  if (pidPath) {
    await writeFile(pidPath, String(process.pid), "utf8")
  }

  if (childTestMode === "report-ready-without-server") {
    process.send?.({
      type: "ready",
      url: `http://127.0.0.1:${port}`,
    } satisfies DevChildReadyMessage)

    await new Promise<void>((resolvePromise) => {
      // Promises and signal listeners do not keep Node alive. This test child
      // must survive until the parent times out and explicitly stops it.
      const keepAlive = setInterval(() => undefined, 60_000)
      const resolveOnce = () => {
        clearInterval(keepAlive)
        process.off("SIGINT", resolveOnce)
        process.off("SIGTERM", resolveOnce)
        resolvePromise()
      }

      process.once("SIGINT", resolveOnce)
      process.once("SIGTERM", resolveOnce)
    })

    return
  }

  // Test hook: block the real port bind until a gate file is removed. Lets a
  // test deterministically occupy the port first and exercise the EADDRINUSE
  // restart path without racing this child's startup. Never set in production.
  const bindGatePath = process.env.B4_DEV_CHILD_BIND_GATE_PATH
  if (bindGatePath) {
    await waitForBindGateRelease(bindGatePath)
  }

  let runtimeServer: Awaited<ReturnType<typeof startRuntimeServer>> | null = null
  let shuttingDown = false
  let resolveClosed!: () => void
  const closed = new Promise<void>((resolve) => {
    resolveClosed = resolve
  })

  try {
    runtimeServer = await startRuntimeServer({
      appRoot: options.appRoot,
      // The parent kills this process once its own timeout is up. Stop waiting
      // for running work halfway there, so the rest of that time is left to
      // record how the Run ended. A Run killed first is lost (`execution_lost`),
      // and its thread would refuse every later message.
      drainDeadlineMs: Math.max(0, Math.floor(readDevShutdownTimeoutMs() / 2)),
      port,
    })
  } catch (error) {
    const errorCode = getErrorCode(error)

    process.send?.({
      ...(typeof errorCode === "string" ? { code: errorCode } : {}),
      message: formatErrorMessage(error),
      type: "startup-error",
    } satisfies DevChildStartupErrorMessage)

    throw new CliError(formatErrorMessage(error), 1)
  }

  const shutdown = async () => {
    if (shuttingDown) {
      return
    }

    shuttingDown = true

    try {
      await runtimeServer.close()
    } finally {
      resolveClosed()
    }
  }

  process.once("SIGINT", () => {
    void shutdown()
  })
  process.once("SIGTERM", () => {
    void shutdown()
  })

  process.send?.({
    type: "ready",
    url: runtimeServer.url,
  } satisfies DevChildReadyMessage)

  setDevRunListener(({ routeKind }) => {
    // An orphaned child has no channel; the callback keeps a failed send from
    // surfacing as an unhandled `error` event on process.
    if (!process.connected) return
    process.send?.(
      { type: "run-finished", routeKind } satisfies DevChildRunFinishedMessage,
      undefined,
      {},
      () => {},
    )
  })

  await closed
}

export function spawnDevChild(options: SpawnDevChildOptions): SpawnedDevChild {
  const childEntryPath = resolve(process.argv[1] ?? "")

  if (childEntryPath.length === 0) {
    throw new Error("Cannot start a dev child without a CLI entry path")
  }

  const child = spawn(
    process.execPath,
    [
      ...process.execArgv,
      childEntryPath,
      "__dev-child",
      "--app-root",
      options.appRoot,
      "--port",
      String(options.port),
    ],
    {
      env: { ...process.env, [DEV_CHILD_RESTART_ENV]: options.restart ? "1" : "0" },
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    },
  )

  let resolvedReady = false
  let stderr = ""
  let resolveReady!: (url: string) => void
  let rejectReady!: (error: Error) => void
  const ready = new Promise<string>((resolve, reject) => {
    resolveReady = resolve
    rejectReady = reject
  })
  const unexpectedExit = new Promise<number | null>((resolve) => {
    child.once("close", (code) => {
      if (!resolvedReady) {
        rejectReady(
          new DevChildStartupError(stderr || `Dev child exited with code ${code ?? "unknown"}`),
        )
        return
      }

      resolve(code)
    })
  })

  child.stderr?.on("data", (chunk) => {
    const text = String(chunk)
    if (resolvedReady) options.onStderr?.(text)
    else stderr += text
  })

  // Attached unconditionally — the listener is what puts the stream in flowing
  // mode, so this is the drain as well as the forward.
  child.stdout?.on("data", (chunk) => {
    options.onStdout?.(String(chunk))
  })

  child.on("message", (message: unknown) => {
    if (!isDevChildMessage(message)) {
      return
    }

    if (message.type === "startup-error") {
      rejectReady(new DevChildStartupError(message.message, message.code))
      return
    }

    // Not a readiness signal: it must never reach the fall-through below.
    if (message.type === "run-finished") {
      // Only a known route kind may reach the emitter; anything else is dropped.
      if (!isDevChildRunFinishedMessage(message)) {
        return
      }
      try {
        options.onRunFinished?.(message.routeKind)
      } catch {
        // Usage reporting never disturbs the dev session.
      }
      return
    }

    resolvedReady = true
    if (stderr) options.onStderr?.(stderr)
    resolveReady(message.url)
  })

  return {
    stderr: () => stderr,
    stop: async (timeoutMs) => {
      if (child.exitCode !== null) {
        return { forced: false as const }
      }

      child.kill("SIGTERM")

      const exitedGracefully = await Promise.race([
        waitForExit(child).then(() => true),
        delay(timeoutMs).then(() => false),
      ])

      if (exitedGracefully) {
        return { forced: false as const }
      }

      child.kill("SIGKILL")
      await waitForExit(child)

      return { forced: true as const }
    },
    waitForReady: async () => await ready,
    waitForUnexpectedExit: async () => await unexpectedExit,
  }
}

function getErrorCode(error: unknown): string | undefined {
  return typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string"
    ? error.code
    : undefined
}

function isDevChildMessage(value: unknown): value is DevChildMessage {
  return typeof value === "object" && value !== null && "type" in value
}

async function waitForExit(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) {
    return
  }

  await new Promise<void>((resolve) => {
    child.once("close", () => {
      resolve()
    })
  })
}

async function delay(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms))
}

// Poll until the gate file is gone (or the bounded deadline lapses, fail-open so
// a stray gate file can never wedge a real session). Test-only; see the call site.
async function waitForBindGateRelease(gatePath: string): Promise<void> {
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    try {
      await access(gatePath)
    } catch {
      return
    }
    await delay(10)
  }
}

function readIntFromEnv(name: string, fallback: number): number {
  const rawValue = process.env[name]

  if (!rawValue) {
    return fallback
  }

  const parsedValue = Number(rawValue)
  return Number.isFinite(parsedValue) ? parsedValue : fallback
}
