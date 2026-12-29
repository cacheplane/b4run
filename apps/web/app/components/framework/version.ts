import { readFileSync } from "node:fs"
import { join } from "node:path"
import { webContentRoot } from "../../../lib/content-root"

/** The packages release together, so @b4run/sdk's version is B4's. Read when the site builds. */
export function frameworkVersion(): string {
  const manifest = join(webContentRoot(), "../../../packages/sdk/package.json")
  return (JSON.parse(readFileSync(manifest, "utf8")) as { version: string }).version
}
