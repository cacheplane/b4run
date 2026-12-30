import { resolve } from "node:path"
import {
  manifestArtifactEntries,
  readPublicSourceInventory,
} from "../../../../scripts/lib/docs-api-inventory.mjs"
import {
  API_REFERENCE_PAGES,
  ARTIFACT_REGISTRY,
  artifactAddressFor,
  PACKAGE_CATALOG,
  validateApiReferenceRegistries,
} from "../../app/components/docs/api-reference"
import { type Entry, entryHref } from "../../lib/api/model"

export const root = resolve(import.meta.dirname, "../../../..")
export const output = resolve(root, "apps/web/generated/api")
export const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

export async function registry() {
  validateApiReferenceRegistries({
    pages: API_REFERENCE_PAGES,
    artifacts: ARTIFACT_REGISTRY,
    packages: PACKAGE_CATALOG,
  })
  const inventory = await readPublicSourceInventory(root)
  const packages = inventory.packages as {
    dir: string
    packageJson: { name: string; exports?: Record<string, { types?: string }> }
  }[]
  const manifest: string[] = manifestArtifactEntries(packages.map((p) => p.packageJson))
    .map(({ address }: { address: string }) => address)
    .sort()
  const policy = ARTIFACT_REGISTRY.filter((a) => a.kind !== "generated")
    .map(artifactAddressFor)
    .sort()
  if (manifest.join() !== policy.join())
    throw new Error(
      "API registry differs from manifests: " +
        [
          ...manifest.filter((a) => !policy.includes(a)),
          ...policy.filter((a) => !manifest.includes(a)),
        ].join(", "),
    )
  const paths: Record<string, string> = {
    "#default-model-importer": "packages/langchain/src/default-model-importer.ts",
  }
  const entries: Entry[] = []
  for (const a of ARTIFACT_REGISTRY) {
    if (a.kind !== "import" || a.surfaceKind !== "typescript-runtime") continue
    const { packageName, subpath, runtime, audience, purity, stability } = a
    const pkg = packages.find((p) => p.packageJson.name === packageName)
    const target = pkg?.packageJson.exports?.[subpath]?.types
    if (!pkg || !target?.startsWith("./dist/"))
      throw new Error(`Unknown declaration target ${artifactAddressFor(a)}`)
    const importPath = packageName + subpath.slice(1)
    // All secondary builds, including Angular's ngc build, preserve the src tree.
    const stem = target.replace("./dist/", "src/").replace(/\.d\.ts$/, "")
    const source = [".ts", ".tsx"]
      .map((ext) => `${pkg.dir}/${stem}${ext}`)
      .find((path) => Object.hasOwn(inventory.files, path))
    if (!source) throw new Error(`No source for ${importPath} at ${stem}`)
    paths[importPath] = source
    // Internal imports are compiler inputs only. Static, operated and generated
    // artifacts retain their separate policy labels in the catalog.
    const policyEntry = PACKAGE_CATALOG.find((p) => p.packageName === packageName)
    if (!policyEntry) throw new Error(`Missing package ${packageName}`)
    if (a.coverage !== "internal")
      entries.push({
        purpose: policyEntry.purpose,
        guide: policyEntry.conceptualGuideDestination,
        source,
        packageName,
        importPath,
        runtime,
        audience,
        purity,
        stability,
        href: entryHref(importPath),
      })
  }
  return { entries: entries.sort((a, b) => compare(a.importPath, b.importPath)), paths, inventory }
}
