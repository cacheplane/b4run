import { lstat, mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from "node:fs/promises"
import { basename, dirname, join, relative, resolve, sep } from "node:path"
import { discoverRoutes } from "@b4run/core/node"
import { knownTargetNames } from "../build/targets/index.js"
import { loadB4Config } from "../node-config.js"
import { CliError } from "../output.js"
import { emitLangSmithStage, StagePolicyError } from "./langsmith-stage.js"
import { captureProject } from "./project-capture.js"
import { ProjectInputError } from "./project-tree.js"
import { qualifyStage } from "./qualification.js"

async function requireAbsent(path: string) {
  try {
    await lstat(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return
  }
  throw new CliError("PACK_OUTPUT: Choose a new output directory outside the project.")
}

/** This is a build command for trusted projects. Config, routes and auth execute locally. */
export async function packLangSmith(cwd: string, destination: string) {
  const project = await realpath(cwd)
  const output = resolve(destination)
  const parent = await realpath(dirname(output))
  const path = join(parent, basename(output))
  const fromProject = relative(project, path)
  if (!fromProject.startsWith(`..${sep}`) && fromProject !== "..")
    throw new CliError("PACK_OUTPUT: Choose an output directory outside the project.")
  await requireAbsent(path)
  const scratch = await mkdtemp(join(parent, ".b4-pack-"))
  try {
    const stage = join(scratch, "stage")
    await mkdir(stage, { mode: 0o700 })
    const source = await captureProject(cwd, stage).catch((error) => {
      if (error instanceof ProjectInputError) throw new CliError(`PACK_CAPTURE: ${error.message}`)
      throw new CliError(
        "PACK_CAPTURE: Check the standalone npm lock, file types, names and project size.",
      )
    })
    // Resolve already installed dependencies during discovery. The link lives
    // outside the exported tree and is never included in the artifact.
    await symlink(join(project, "node_modules"), join(scratch, "node_modules"), "dir")
    // Bound config search when the project omits tsconfig.json.
    await writeFile(join(scratch, "tsconfig.json"), "{}", { flag: "wx" })
    const { config } = await loadB4Config({ appRoot: stage }).catch(() => {
      throw new CliError("PACK_CONFIG: Check b4.config.ts and install project dependencies.")
    })
    const targets = config.build?.targets
    if (
      Array.isArray(config) ||
      Object.keys(config).some((key) => key !== "appDir" && key !== "build") ||
      (config.appDir !== undefined && config.appDir !== "src/app") ||
      (config.build !== undefined &&
        (!config.build ||
          typeof config.build !== "object" ||
          Array.isArray(config.build) ||
          Object.keys(config.build).some((key) => key !== "targets"))) ||
      (targets !== undefined &&
        (!Array.isArray(targets) ||
          !targets.includes("langsmith") ||
          targets.some((target) => !knownTargetNames().includes(target))))
    ) {
      throw new CliError(
        "PACK_PROFILE: Only the default src/app directory and build.targets including langsmith are supported.",
      )
    }
    const manifest = await discoverRoutes({ appRoot: stage }).catch(() => {
      throw new CliError("PACK_DISCOVERY: Check routes and their installed dependencies.")
    })
    const result = await emitLangSmithStage(stage, manifest).catch((error) => {
      if (error instanceof StagePolicyError) throw new CliError(`PACK_POLICY: ${error.message}`)
      throw new CliError(
        "PACK_POLICY: Check static agent routes, runtime dependencies, auth and ownedThreads().",
      )
    })
    if (!result.auth) throw new CliError("PACK_POLICY: Authentication is required.")
    const report = await qualifyStage(stage, source.files, result.graphs, result.toolSchemas).catch(
      () => {
        throw new CliError(
          "PACK_STAGE: Staged files differ from the expected package. Check for writes during module import.",
        )
      },
    )
    await requireAbsent(path)
    await rename(stage, path)
    return report
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}
