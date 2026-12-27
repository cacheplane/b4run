#!/usr/bin/env node

export { type B4Config, config } from "@b4run/core"
export {
  type ServeFallback,
  type ServeGuard,
  type ServeHandle,
  type ServeOptions,
  serve,
} from "./lib/dev/serve.js"
export {
  type ServeRuntimeHandle,
  type ServeRuntimeOptions,
  serveRuntime,
} from "./lib/dev/serve-runtime.js"
export { cleanupWorkspaces } from "./lib/runtime/cleanup-workspaces.js"
export {
  type B4StaticModules,
  loadStaticModules,
  type StaticRouteModule,
} from "./lib/runtime/static-modules.js"
export { type WithWorkspaceOptions, withWorkspace } from "./lib/runtime/with-workspace.js"

import { realpathSync } from "node:fs"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { errorDocsUrl } from "@b4run/sdk"
import { Command, CommanderError } from "commander"

import { registerAddCommand } from "./commands/add.js"
import { registerApprovalsCommand } from "./commands/approvals.js"
import { registerBuildCommand } from "./commands/build.js"
import { registerCheckCommand } from "./commands/check.js"
import { registerClientToolsCommand } from "./commands/client-tools.js"
import { registerDevCommand } from "./commands/dev.js"
import { registerDocsCommand } from "./commands/docs.js"
import { registerEvalCommand } from "./commands/eval.js"
import { registerInspectCommand } from "./commands/inspect.js"
import { registerMemoryCommand } from "./commands/memory.js"
import { registerPackCommand } from "./commands/pack.js"
import { registerRoutesCommand } from "./commands/routes.js"
import { registerRunCommand } from "./commands/run.js"
import { registerStartCommand } from "./commands/start.js"
import { registerTestCommand } from "./commands/test.js"
import { registerThreadsCommand } from "./commands/threads.js"
import { registerTypegenCommand } from "./commands/typegen.js"
import { registerVerifyCommand } from "./commands/verify.js"
import { registerDevChildCommand } from "./lib/dev/dev-child.js"
import { diagnose } from "./lib/diagnostics.js"
import { CliError, type CommandIo, createNodeIo, writeLine } from "./lib/output.js"
import { createSignalsEmitter, type SignalsEmitter } from "./lib/signals/emitter.js"

export function renderError(error: unknown): string {
  const diag = diagnose(error)
  if (diag) return `${diag.summary}\n\n${diag.hint}`
  return error instanceof Error ? error.message : String(error)
}

interface RunOptions {
  readonly signals?: SignalsEmitter
}

export function createProgram(
  io: CommandIo,
  options: { readonly signals?: SignalsEmitter } = {},
): Command {
  const program = new Command()

  program
    .name("b4")
    .description("B4.run CLI")
    // Required for `memory`'s passThroughOptions: commander only honours a subcommand's
    // pass-through when the parent parses options positionally.
    .enablePositionalOptions()
    .exitOverride()
    .configureOutput({
      writeErr: (message) => {
        io.stderr(message)
      },
      writeOut: (message) => {
        io.stdout(message)
      },
    })

  registerAddCommand(program, io)
  registerApprovalsCommand(program, io)
  registerBuildCommand(program, io)
  registerCheckCommand(program, io)
  registerClientToolsCommand(program, io)
  registerDevCommand(program, io, options.signals)
  registerDocsCommand(program, io)
  registerEvalCommand(program, io)
  registerInspectCommand(program, io)
  registerMemoryCommand(program, io)
  registerPackCommand(program, io)
  registerRunCommand(program, io)
  registerRoutesCommand(program, io)
  registerStartCommand(program, io)
  registerTestCommand(program, io)
  registerThreadsCommand(program, io)
  registerTypegenCommand(program, io)
  registerVerifyCommand(program, io)
  registerDevChildCommand(program)

  return program
}

export async function run(
  argv: readonly string[],
  io: CommandIo = createNodeIo(),
  options: RunOptions = {},
): Promise<number> {
  const signals = options.signals ?? createSignalsEmitter({ io })
  const program = createProgram(io, { signals })
  program.hook("preAction", (_thisCommand, actionCommand) => {
    signals.commandStarted(actionCommand.name())
  })
  const startedAt = performance.now()
  const durationMs = (): number => Math.round(performance.now() - startedAt)

  try {
    await program.parseAsync([...argv], { from: "user" })
    signals.commandCompleted({ outcome: "ok", durationMs: durationMs() })
    return 0
  } catch (error) {
    if (error instanceof CliError) {
      signals.commandCompleted({
        outcome: error.exitCode === 130 ? "cancelled" : "error",
        durationMs: durationMs(),
        error,
      })
      writeLine(io.stderr, error.message)
      if (error.code !== undefined) {
        const url = errorDocsUrl(error.code)
        writeLine(io.stderr, url ? `  [${error.code}] See ${url}` : `  [${error.code}]`)
      }
      return error.exitCode
    }

    if (error instanceof CommanderError) {
      return error.exitCode
    }

    signals.commandCompleted({
      outcome: error instanceof Error && error.name === "AbortError" ? "cancelled" : "error",
      durationMs: durationMs(),
      error,
    })
    writeLine(io.stderr, renderError(error))
    return 1
  } finally {
    try {
      await signals.flush()
    } catch {
      // Usage reporting must never change the command's outcome.
    }
  }
}

export function isExecutedAsMain(importMetaUrl: string, argv1 = process.argv[1]): boolean {
  if (!argv1) {
    return false
  }

  try {
    return realpathSync(resolve(argv1)) === realpathSync(fileURLToPath(importMetaUrl))
  } catch {
    return false
  }
}

if (isExecutedAsMain(import.meta.url)) {
  run(process.argv.slice(2)).then(
    (exitCode) => {
      process.exit(exitCode)
    },
    (error) => {
      process.stderr.write(`${renderError(error)}\n`)
      process.exit(1)
    },
  )
}
