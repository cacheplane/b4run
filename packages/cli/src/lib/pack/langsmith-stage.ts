import { mkdir, readdir, readFile, writeFile } from "node:fs/promises"
import { join, relative, resolve, sep } from "node:path"
import { pathToFileURL } from "node:url"
import type { RouteManifest } from "@b4run/core"
import { extractToolSchemasForRoute } from "@b4run/core/node"
import { isB4Agent, ownedThreadsOptions } from "@b4run/sdk"
import { emitLangSmithEntries, langSmithEntrySlug } from "../build/targets/langsmith.js"
import { loadAuth } from "../dev/auth-node.js"
import { findMiddlewareFile } from "../dev/middleware-node.js"
import { CliError } from "../output.js"
import { registerTsxLoader } from "../runtime/register-tsx-loader.js"
import { discoverToolDefinitions } from "../runtime/tool-discovery.js"
import { writeToolSchemas } from "../typegen/run-typegen.js"
import { checkProjectPath } from "./project-tree.js"

const runtimePackages = ["@b4run/cli", "@b4run/sdk", "@b4run/langchain", "@langchain/langgraph-sdk"]
const agentFields = new Set(["model", "provider", "systemPrompt", "description"])
const stageInputs = new Set([
  "package.json",
  "package-lock.json",
  "b4.config.ts",
  "tsconfig.json",
  "AGENTS.md",
  "src",
  "test",
  "tests",
])

/** Only fixed, reviewable messages from this stage may be surfaced to the operator. */
export class StagePolicyError extends CliError {}

function refuse(message: string): never {
  throw new StagePolicyError(message, 1, { code: "B4_E1005" })
}

async function checkInputs(appRoot: string) {
  const inputs = await readdir(appRoot)
  if (inputs.some((name) => !stageInputs.has(name))) {
    refuse("LangSmith packaging needs a clean stage without inherited configuration or ignores.")
  }
  const pkg = JSON.parse(await readFile(join(appRoot, "package.json"), "utf8"))
  for (const name of runtimePackages) {
    const version = pkg.dependencies?.[name]
    if (typeof version !== "string" || !version.trim()) {
      refuse(`Declare ${name} in package.json dependencies for the LangSmith runtime.`)
    }
  }
  if (findMiddlewareFile(appRoot)) refuse("LangSmith cannot run app middleware.")
}

// Flattening /a/b and /a-b produces the same file. Reserve every name first,
// including the adapter, even on filesystems that distinguish case.
function checkEntries(appRoot: string, manifest: RouteManifest) {
  if (manifest.appRoot !== appRoot || !manifest.routes.length) {
    refuse("Discover at least one agent route inside the staged project.")
  }
  const names = new Set(["auth.ts"])
  for (const route of manifest.routes) {
    const name = `${langSmithEntrySlug(route.id)}.ts`.toLowerCase()
    checkProjectPath(name)
    if (names.has(name))
      refuse(
        "LangSmith entry collision. Rename routes that flatten to the same filename, including auth.ts.",
      )
    names.add(name)
  }
  for (const route of manifest.routes) {
    const path = relative(appRoot, route.entryFile).split(sep).join("/")
    checkProjectPath(path)
    if (!path.startsWith("src/app/") || resolve(route.routeDir, "index.ts") !== route.entryFile) {
      refuse("LangSmith routes must be staged under src/app.")
    }
    if (route.kind !== "agent" || !/^\/(?:[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*)?$/.test(route.id)) {
      refuse("The LangSmith prototype supports static agent routes only.")
    }
  }
}

async function checkAgents(manifest: RouteManifest) {
  for (const route of manifest.routes) {
    const files = await readdir(route.routeDir)
    if (files.some((name) => /^index\.js$/i.test(name)))
      refuse("Remove index.js shadowing the agent entry index.ts.")
    if (
      files.some((name) =>
        /^(?:memory\.(?:ts|md)|plan\.md|state\.ts|skills|subagents)$/i.test(name),
      )
    ) {
      refuse(
        "The LangSmith prototype cannot carry route memory, planning, state, skills or subagents.",
      )
    }
    const { default: agent } = await import(pathToFileURL(route.entryFile).href)
    if (!isB4Agent(agent)) refuse("Each route must default-export an SDK agent().")
    if ("tools" in agent || "subagents" in agent) {
      refuse("The LangSmith prototype cannot carry explicit tools or subagents policies.")
    }
    if (Object.keys(agent).some((key) => !agentFields.has(key))) {
      refuse(
        "Unsupported LangSmith agent field. Use model, provider, systemPrompt and description only.",
      )
    }
    if (
      agent.model !== "gpt-5.4-mini" ||
      (agent.provider !== undefined && agent.provider !== "openai") ||
      typeof agent.systemPrompt !== "string"
    ) {
      refuse("The LangSmith prototype requires gpt-5.4-mini and a systemPrompt.")
    }
  }
}

async function checkAuth(appRoot: string) {
  const files = await readdir(join(appRoot, "src"))
  for (const stem of ["auth", "thread-access"]) {
    if (
      !files.includes(`${stem}.ts`) ||
      files.some((name) => name.toLowerCase() === `${stem}.js`)
    ) {
      refuse(`Provide src/${stem}.ts without a shadowing JavaScript file.`)
    }
  }
  const auth = await loadAuth(appRoot).catch(() => undefined)
  if (!auth || Object.keys(auth).some((key) => key !== "authenticate")) {
    refuse("src/auth.ts must default-export defineAuth({ authenticate }).")
  }
  // The generated adapter imports the default even though dev also accepts a
  // named threadAccess. Validate exactly the export the host will see.
  const href = pathToFileURL(join(appRoot, "src/thread-access.ts")).href
  const policy = await import(href).then(
    (mod) => mod.default,
    () => undefined,
  )
  const options = ownedThreadsOptions(policy)
  if (!options || Object.keys(options).length > 0) {
    refuse(
      "src/thread-access.ts must default-export ownedThreads() without adminsRead or custom options.",
    )
  }
}

// LangSmith addresses graphs by a single URL segment. Escape literal underscores
// first so /a_sb and /a/b stay distinct. checkEntries admits only static agents.
function hostedGraphKey(assistantId: string): string {
  const path = assistantId.slice(1, -"#agent".length)
  return path.replaceAll("_", "_u").replaceAll("/", "_s") || "_r"
}

/**
 * Run on a captured, trusted app with dependencies available outside the stage.
 * The caller verifies the resulting stage before release.
 */
export async function emitLangSmithStage(
  appRoot: string,
  manifest: RouteManifest,
): Promise<{ graphs: Record<string, string>; auth: boolean; toolSchemas?: string[] }> {
  checkEntries(appRoot, manifest)
  await checkInputs(appRoot)
  await registerTsxLoader()
  await checkAgents(manifest)
  await checkAuth(appRoot)
  for (const route of manifest.routes) {
    await discoverToolDefinitions({ appRoot, routeDir: route.routeDir }).catch(() => {
      refuse("Check shared and route tool exports and their runtime dependencies.")
    })
  }
  // A module import can itself write an ignore file or a configuration.
  await checkInputs(appRoot)

  const b4Dir = join(appRoot, ".b4")
  const buildDir = join(b4Dir, "build")
  await mkdir(b4Dir)
  await mkdir(buildDir)
  const { graphs, auth } = await emitLangSmithEntries({ appRoot, buildDir, manifest })
  if (!auth) refuse("Missing LangSmith authentication adapter.")
  // Keep only the runtime's inferred tool parameters. The rest of typegen
  // (editor declarations and local state) does not belong in the package.
  const toolSchemas: string[] = []
  for (const route of manifest.routes) {
    const schemas = await extractToolSchemasForRoute({
      appRoot,
      routeDir: route.routeDir,
      sharedToolsDir: join(appRoot, "src"),
    })
    if (!schemas.length) continue
    const slug = langSmithEntrySlug(route.id)
    await writeToolSchemas(b4Dir, slug, schemas)
    toolSchemas.push(`.b4/routes/${slug}/tools.json`)
  }
  const config = {
    graphs: Object.fromEntries(
      Object.entries(graphs).map(([id, entry]) => [hostedGraphKey(id), entry]),
    ),
    dependencies: ["."],
    node_version: "24",
    auth: auth.config,
  }
  await writeFile(join(appRoot, "langgraph.json"), `${JSON.stringify(config, null, 2)}\n`, {
    flag: "wx",
  })
  return { graphs, auth: true, ...(toolSchemas.length ? { toolSchemas: toolSchemas.sort() } : {}) }
}
