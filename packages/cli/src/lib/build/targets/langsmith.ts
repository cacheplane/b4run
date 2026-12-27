import { readFile, writeFile } from "node:fs/promises"
import { dirname, join, relative, resolve } from "node:path"
import { extractDeploymentConfig } from "../deployment-config.js"
import type { BuildEmitContext, BuildTarget } from "./index.js"
import { emitLangSmithAuth } from "./langsmith-auth.js"

export function langSmithEntrySlug(routeId: string): string {
  return (
    routeId.replace(/^\//, "").replace(/\//g, "-").replace(/\[/g, "").replace(/\]/g, "") || "index"
  )
}

/** The package stage and ordinary build share runtime entries but own their configs separately. */
export async function emitLangSmithEntries({ appRoot, buildDir, io, manifest }: BuildEmitContext) {
  // src/auth.ts compiles to LangGraph's `auth.path`, with an `ownedThreads`
  // thread policy as its handlers. Anything that cannot run there (a
  // hand-written policy, per-caller memory, an `x-*` secret) is refused
  // before a single artifact is written.
  const auth = await emitLangSmithAuth({ appRoot, buildDir, manifest, ...(io ? { io } : {}) })
  const artifacts: string[] = auth ? [auth.file] : []
  const graphs: Record<string, string> = {}

  for (const route of manifest.routes) {
    const entryFilePath = join(buildDir, `${langSmithEntrySlug(route.id)}.ts`)
    const relativeRoutePath = relative(dirname(entryFilePath), route.routeDir)
    const routeImportPath = `${relativeRoutePath}/index.js`

    let entryContent: string

    if (route.kind === "agent") {
      const relativeRouteFile = relative(dirname(entryFilePath), route.entryFile)
        .replaceAll("\\", "/")
        .replace(/\.ts$/, ".js")
      entryContent = [
        `import { fileURLToPath } from "node:url"`,
        `import { materializeResolvedRouteGraph } from "@b4run/cli/runtime"`,
        ``,
        `const appRoot = fileURLToPath(new URL("../..", import.meta.url))`,
        ``,
        `export const graph = await materializeResolvedRouteGraph({`,
        `  appRoot,`,
        `  routeFile: fileURLToPath(new URL(${JSON.stringify(relativeRouteFile)}, import.meta.url)),`,
        `  routeId: ${JSON.stringify(route.id)},`,
        `  routePath: ${JSON.stringify(route.pathname)},`,
        `})`,
        ``,
      ].join("\n")
    } else {
      const exportName = route.kind
      entryContent = [
        `import { ${exportName} } from "${routeImportPath}"`,
        ``,
        `export const graph = ${exportName}`,
        ``,
      ].join("\n")
    }

    await writeFile(entryFilePath, entryContent, "utf8")
    artifacts.push(entryFilePath)

    const assistantId = `${route.id}#${route.kind}`
    const relativeEntryPath = `./${relative(appRoot, entryFilePath)}`
    graphs[assistantId] = `${relativeEntryPath}:graph`
  }

  return { auth, artifacts, graphs }
}

/**
 * The LangSmith deploy target. Emits the per-route materialized graph entry
 * files plus a merged `langgraph.json`. This is the original `b4 build`
 * behavior, moved verbatim behind the target seam.
 */
export const langsmithTarget: BuildTarget = {
  name: "langsmith",
  async emit(context: BuildEmitContext) {
    const { appRoot, buildDir } = context
    const { auth, artifacts, graphs } = await emitLangSmithEntries(context)
    const userLanggraphPath = resolve(appRoot, "langgraph.json")
    let userConfig: Record<string, unknown> = {}

    try {
      const raw = await readFile(userLanggraphPath, "utf8")
      userConfig = JSON.parse(raw) as Record<string, unknown>
    } catch {
      // No user langgraph.json — start with empty config
    }

    const deployment = extractDeploymentConfig(appRoot)

    const mergedConfig = {
      ...userConfig,
      graphs,
      dependencies: deployment.dependencies,
      env: deployment.env,
      node_version: deployment.node_version,
      ...(auth ? { auth: auth.config } : {}),
    }

    const outputLanggraphPath = join(buildDir, "langgraph.json")
    await writeFile(outputLanggraphPath, `${JSON.stringify(mergedConfig, null, 2)}\n`, "utf8")
    artifacts.push(outputLanggraphPath)

    return { artifacts }
  },
}
