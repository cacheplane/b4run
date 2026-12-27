import { basename, resolve } from "node:path"

// A fresh pack per registry or installer. Keep hooks serial and return archives
// in the caller's order, independent of pnpm's workspace sort order.
export async function packRegistryPackages<T extends { name: string; version: string }>(
  packages: readonly T[],
  packsDir: string,
  runPnpm: (args: readonly string[]) => Promise<string>,
  options: { readonly build?: boolean } = {},
) {
  if (!packages.length) throw new Error("Cannot pack an empty public inventory")
  const destination = resolve(packsDir)
  const filters = packages.flatMap(({ name }) => ["--filter", name])
  if (options.build) {
    await runPnpm([...filters, "--workspace-concurrency=1", "run", "build"])
  }
  const stdout = await runPnpm([
    ...filters,
    "pack",
    "--recursive",
    "--workspace-concurrency=1",
    "--json",
    "--pack-destination",
    destination,
  ])
  const rows: unknown = JSON.parse(stdout)
  if (!Array.isArray(rows) || rows.length !== packages.length) {
    throw new Error("Incomplete pnpm pack output")
  }
  const byName = new Map(rows.map((row) => [row?.name, row]))
  const seen = new Set<string>()
  return packages.map((pkg) => {
    const filename = `${pkg.name.replace(/^@/, "").replace("/", "-")}-${pkg.version}.tgz`
    const tarballPath = resolve(destination, filename)
    const row = byName.get(pkg.name)
    if (
      basename(filename) !== filename ||
      row?.version !== pkg.version ||
      row.filename !== tarballPath ||
      seen.has(tarballPath)
    ) {
      throw new Error(`Unexpected pnpm pack output for ${pkg.name}`)
    }
    seen.add(tarballPath)
    return { ...pkg, tarballPath }
  })
}
