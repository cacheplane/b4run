import type { RouteManifest } from "@b4run/core"

import { validateMiddlewareAfter } from "../dev/middleware.js"
import { loadMiddleware } from "../dev/middleware-node.js"
import { CliError, type CommandIo, formatErrorMessage, writeLine } from "../output.js"
import { registerTsxLoader } from "../runtime/register-tsx-loader.js"

/**
 * The check of the middleware's `after` that a server makes at startup, for
 * `b4 check` and `b4 build`. It has to import the middleware file, which may
 * read a secret that only exists where the app runs, so a failed import is
 * reported on stderr and does not fail the command. Returns whether that
 * failure was source that does not parse, which no environment can fix.
 */
export async function checkMiddlewareAfter(
  manifest: RouteManifest,
  io: CommandIo,
): Promise<{ readonly syntaxError?: CliError }> {
  await registerTsxLoader()
  let middleware: Awaited<ReturnType<typeof loadMiddleware>>
  try {
    middleware = await loadMiddleware(manifest.appRoot)
  } catch (error) {
    const cause = error instanceof CliError ? (error.cause ?? error) : error
    if (error instanceof CliError && isSyntaxError(cause)) return { syntaxError: error }
    reportUnchecked(io, cause)
    return {}
  }
  validateMiddlewareAfter(
    middleware,
    manifest.routes.map((route) => route.id),
  )
  return {}
}

/** Say that the list was not checked, and why, without claiming anything is wrong with the app. */
export function reportUnchecked(io: CommandIo, cause: unknown): void {
  writeLine(
    io.stderr,
    "middleware after.routes was not checked: the middleware file could not be imported here " +
      `(${formatErrorMessage(cause)}). This command does not read .env. The server checks the list when it starts.`,
  )
}

/**
 * Whether a file failed to parse. Not any `SyntaxError`: `JSON.parse` of an
 * unset variable throws one too, and a missing export is a link failure that
 * generated code can fix.
 */
function isSyntaxError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  // The TypeScript loader's.
  if (error.name === "TransformError") return true
  return error.name === "SyntaxError" && /\bcompileSourceTextModule\b/.test(error.stack ?? "")
}
