import type { Command } from "commander"
import { CliError, type CommandIo, writeLine } from "../lib/output.js"
import { packLangSmith } from "../lib/pack/stage.js"

interface PackOptions {
  readonly target: string
  readonly output: string
  readonly cwd?: string
  readonly json?: boolean
}

export function registerPackCommand(program: Command, io: CommandIo): void {
  program
    .command("pack")
    .description("Prepare a trusted project for LangSmith locally (executes project code)")
    .requiredOption("--target <target>", "Deployment profile (langsmith)")
    .requiredOption("--output <dir>", "New directory outside the project")
    .option("--cwd <path>", "Project directory")
    .option("--json", "Print the unverified package inventory as JSON")
    .action(async (options: PackOptions) => {
      if (options.target !== "langsmith")
        throw new CliError("PACK_TARGET: Select --target langsmith.")
      const report = await packLangSmith(options.cwd ?? process.cwd(), options.output)
      writeLine(
        io.stdout,
        options.json
          ? JSON.stringify(report)
          : `Prepared ${report.files.length} files at ${options.output} (unverified, no deployment).\nStage SHA-256 ${report.stageSha256}`,
      )
    })
}
