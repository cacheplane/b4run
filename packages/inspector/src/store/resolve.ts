import { existsSync } from "node:fs"
import { join } from "node:path"
import type { Embedder } from "@b4run/core"
import type { MemoryStore, RecallRankingOptions, VectorRankingOptions } from "@b4run/memory"

import { resolveIdentityKeys } from "./identity"
import { importCore, importCoreNode, importMemory } from "./runtime-imports"

export interface ResolvedStore {
  readonly store: MemoryStore
  readonly embedder?: Embedder
  readonly appRoot: string
}

let cached: Promise<ResolvedStore> | undefined

/** Resolve the app's LIVE MemoryStore once per server process. */
export function resolveStore(): Promise<ResolvedStore> {
  if (!cached) {
    const attempt = doResolve()
    // Don't cache rejections: a transient failure would otherwise poison the
    // process. Note a FIXED b4.config.ts still needs a server restart — the
    // ESM module cache holds the previously imported config module.
    attempt.catch(() => {
      if (cached === attempt) cached = undefined
    })
    cached = attempt
  }
  return cached
}

/**
 * resolveStore(), with rejections mapped onto the routes' {error} JSON
 * contract: a missing/typo'd B4_APP_ROOT or broken b4.config.ts must reach
 * the UI as JSON {error}, not Next's generic non-JSON 500 page.
 */
export async function storeOr500(): Promise<ResolvedStore | Response> {
  try {
    return await resolveStore()
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause)
    return Response.json({ error: message }, { status: 500 })
  }
}

/** Keep the authorized snapshot through policy loading and the final locked write. */
export async function reviewMemory(
  id: string,
  action: "approve" | "reject" | "forget",
): Promise<Response> {
  const resolved = await storeOr500()
  if (resolved instanceof Response) return resolved
  const { store, appRoot } = resolved
  const { inspectMemory, approveWithReconcile, deleteInspectedMemory, MemoryMutationError } =
    await importMemory()
  try {
    const inspected = await inspectMemory(store, id)
    if (!inspected) return Response.json({ error: "not found" }, { status: 404 })
    const { namespace, status } = inspected.record
    if (action !== "forget" && status !== "candidate") {
      return Response.json({ error: `not a candidate (status: ${status})` }, { status: 409 })
    }
    if (action === "approve") {
      const identity =
        inspected.record.kind === "semantic"
          ? await resolveIdentityKeys(appRoot, namespace)
          : { keys: [], fallback: false }
      const result = await approveWithReconcile(store, id, {
        inspected,
        identityKeys: identity.keys,
        now: new Date().toISOString(),
      })
      return Response.json({ ...result, identityFallback: identity.fallback })
    }
    await deleteInspectedMemory(store, inspected, {
      candidateOnly: action === "reject",
    })
    return Response.json({ deleted: id })
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause)
    const status = cause instanceof MemoryMutationError ? cause.status : 500
    return Response.json({ error: message }, { status })
  }
}

async function doResolve(): Promise<ResolvedStore> {
  const appRoot = process.env.B4_APP_ROOT
  if (!appRoot) throw new Error("B4_APP_ROOT env var is required to start the B4.run inspector")
  if (!existsSync(appRoot)) {
    // A typo'd path must fail loudly — otherwise we'd silently create
    // <typo>/.b4/memory.sqlite below and serve an empty store.
    throw new Error(`B4_APP_ROOT points at a nonexistent directory: ${appRoot}`)
  }
  const { sqliteMemoryStore } = await importMemory()
  const configPath = join(appRoot, "b4.config.ts")
  if (!existsSync(configPath)) {
    return { store: sqliteMemoryStore({ path: join(appRoot, ".b4", "memory.sqlite") }), appRoot }
  }
  // Present but broken must THROW (actionable), not silently fall back.
  const { loadB4Config } = await importCore()
  // The memo dispatches through a registered loader; the disk one ships from
  // the node subpath, and this server process is the one that has to opt in.
  const { registerNodeConfigLoader } = await importCoreNode()
  registerNodeConfigLoader()
  const loaded = await loadB4Config({ appRoot })
  const memory = loaded.config.memory
  const embedder = memory?.vector?.embedder
  let store: MemoryStore
  if (memory?.store) {
    // MemoryStoreLike (config-facing) carries the full MemoryStore contract —
    // structurally assignable, no cast needed.
    store = memory.store
  } else {
    // Mirrors packages/cli/src/lib/runtime/resolve-memory.ts: thread the recall
    // + hybrid vector TUNING (never the embedder) into the default sqlite store.
    const recall: RecallRankingOptions | undefined = memory?.recall
    const vectorCfg = memory?.vector
    let vector: VectorRankingOptions | undefined
    if (vectorCfg) {
      vector = {
        ...(vectorCfg.weights ? { weights: vectorCfg.weights } : {}),
        ...(vectorCfg.rrfK !== undefined ? { rrfK: vectorCfg.rrfK } : {}),
        ...(vectorCfg.vectorK !== undefined ? { vectorK: vectorCfg.vectorK } : {}),
        ...(vectorCfg.recencyWeight !== undefined
          ? { recencyWeight: vectorCfg.recencyWeight }
          : {}),
        ...(vectorCfg.confidenceWeight !== undefined
          ? { confidenceWeight: vectorCfg.confidenceWeight }
          : {}),
      }
    }
    store = sqliteMemoryStore({
      path: join(appRoot, ".b4", "memory.sqlite"),
      ...(recall ? { recall } : {}),
      ...(vector ? { vector } : {}),
    })
  }
  return { store, ...(embedder ? { embedder } : {}), appRoot }
}
