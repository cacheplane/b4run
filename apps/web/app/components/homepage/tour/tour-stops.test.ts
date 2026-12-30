import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { tourSources } from "./tour-sources"
import { TOUR_ROOT, tourStops } from "./tour-stops"

const repoRoot = fileURLToPath(new URL("../../../../../../", import.meta.url))

describe("the hello agent's files are real", () => {
  it("lists the seven files in order", () => {
    expect(tourStops.map((stop) => stop.file)).toEqual([
      "index.ts",
      "tools/greet.ts",
      "plan.md",
      "memory.ts",
      "skills/greetings/SKILL.md",
      "subagents/translator/index.ts",
      "evals/smoke.eval.ts",
    ])
  })

  it("shows each file exactly as it is on disk", () => {
    for (const stop of tourStops) {
      expect(tourSources[stop.id], stop.origin).toBe(
        readFileSync(resolve(repoRoot, stop.origin), "utf8"),
      )
    }
  })

  it("takes each file from the basic template or from fixtures the web typecheck covers", () => {
    for (const stop of tourStops) {
      expect([
        `packages/devkit/templates/app-basic/${TOUR_ROOT}${stop.file}`,
        `apps/web/app/components/homepage/tour/fixtures/hello/${stop.file}`,
      ]).toContain(stop.origin.replace(/\.template$/, ""))
    }
    // `pnpm --dir apps/web typecheck` compiles every .ts under apps/web, fixtures included,
    // against @b4run/sdk and zod. Keep it that way.
    const tsconfig = JSON.parse(readFileSync(resolve(repoRoot, "apps/web/tsconfig.json"), "utf8"))
    expect(tsconfig.include).toContain("**/*.ts")
    expect(tsconfig.exclude).toEqual(["node_modules"])
  })
})
