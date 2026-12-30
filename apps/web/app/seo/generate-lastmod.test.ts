import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, describe, expect, it } from "vitest"
import * as generatorModule from "../../scripts/generate-seo-lastmod.mjs"

const testDirectory = dirname(fileURLToPath(import.meta.url))
const appRoot = resolve(testDirectory, "..", "..")
const repoRoot = resolve(appRoot, "..", "..")
const generator = join(appRoot, "scripts", "generate-seo-lastmod.mjs")
const generatedManifest = join(appRoot, "app", "seo", "lastmod.generated.json")
const temporaryDirectories: string[] = []

function runGenerator(...args: string[]) {
  return spawnSync(process.execPath, [generator, ...args], {
    cwd: appRoot,
    encoding: "utf8",
  })
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true })
})

/**
 * Why every `--check` assertion carries the child's own output: a stale
 * manifest is the single most common way this file fails, the generator
 * already prints the exact command that fixes it, and asserting on the exit
 * code alone threw that message away. CI showed "expected 1 to be +0" and
 * nothing else, which says neither what is wrong nor what to run (#710).
 */
const checkFailure = (result: { readonly stderr: string; readonly stdout: string }): string =>
  [result.stderr, result.stdout].filter(Boolean).join("\n").trim() ||
  "the generator exited non-zero and printed nothing"

describe("generate-seo-lastmod", () => {
  // These assert the generator's own round trip rather than that the
  // checked-in file is current: `--check` needs Git history, which a shallow
  // CI checkout lacks. The Git-free `--check-routes` gate (below) is what
  // holds the checked-in file to the current routes and content.
  it("accepts a manifest it just generated from today's production visibility", () => {
    const directory = mkdtempSync(join(tmpdir(), "b4-lastmod-"))
    temporaryDirectories.push(directory)
    const output = join(directory, "lastmod.generated.json")

    expect(runGenerator("--output", output).status).toBe(0)
    expect(runGenerator("--check", "--output", output).status).toBe(0)
  })

  it("checks an unchanged manifest without consulting Git history", () => {
    const directory = mkdtempSync(join(tmpdir(), "b4-lastmod-"))
    temporaryDirectories.push(directory)
    const output = join(directory, "lastmod.generated.json")
    const withoutGit = { ...process.env, PATH: "" }

    expect(
      spawnSync(process.execPath, [generator, "--output", output], {
        cwd: appRoot,
        encoding: "utf8",
        env: withoutGit,
      }).status,
    ).toBe(0)

    const result = spawnSync(process.execPath, [generator, "--check", "--output", output], {
      cwd: appRoot,
      encoding: "utf8",
      env: withoutGit,
    })

    expect(result.status, checkFailure(result)).toBe(0)
  })

  it("covers every route the site renders, recorded against its current content", () => {
    // The gate a content PR cannot skip (#823 made regeneration the PR's job).
    // A missing route makes requireValidLastModified throw during the build; a
    // route whose content changed since it was recorded is left misdated on
    // main, because nothing regenerates the manifest after merge.
    const result = runGenerator("--check-routes")

    expect(result.stderr).toBe("")
    expect(result.status).toBe(0)
  })

  it("keeps the manifest unmergeable so a conflict leaves regenerable JSON", () => {
    // The guard for `.gitattributes`. Git writes conflict markers into a file
    // it tries to merge, and markers inside the manifest make it unparseable —
    // so the generator cannot run, and the one command that resolves the
    // conflict is blocked until someone hand-edits generated content. `-merge`
    // keeps one clean side in the worktree instead. Asserted through
    // `check-attr`, which reads whatever a real clone would apply.
    const attribute = spawnSync(
      "git",
      ["check-attr", "merge", "--", "apps/web/app/seo/lastmod.generated.json"],
      { cwd: repoRoot, encoding: "utf8" },
    )

    expect(attribute.status, attribute.stderr).toBe(0)
    expect(attribute.stdout.trim()).toMatch(/merge: unset$/)
  })

  it("reports a route the manifest has never seen", () => {
    const manifest = JSON.parse(readFileSync(generatedManifest, "utf8"))
    const [droppedRoute] = Object.keys(manifest.routes).filter((route) =>
      route.startsWith("/docs/"),
    )
    expect(droppedRoute).toBeDefined()
    delete manifest.routes[droppedRoute as string]

    const directory = mkdtempSync(join(tmpdir(), "b4-lastmod-"))
    temporaryDirectories.push(directory)
    const incomplete = join(directory, "lastmod.generated.json")
    writeFileSync(incomplete, `${JSON.stringify(manifest, null, 2)}\n`)

    const result = runGenerator("--check-routes", "--output", incomplete)

    expect(result.status).toBe(1)
    expect(result.stderr).toContain("missing routes")
    expect(result.stderr).toContain(droppedRoute as string)
    expect(result.stderr).toContain("pnpm --dir apps/web seo:lastmod")
  })

  it("reports a route the manifest still covers after removal", () => {
    const manifest = JSON.parse(readFileSync(generatedManifest, "utf8"))
    manifest.routes["/docs/removed-page"] = {
      lastModified: "2026-01-01T00:00:00.000Z",
      sourceDigest: "0".repeat(64),
      recordDigest: "0".repeat(64),
    }

    const directory = mkdtempSync(join(tmpdir(), "b4-lastmod-"))
    temporaryDirectories.push(directory)
    const stale = join(directory, "lastmod.generated.json")
    writeFileSync(stale, `${JSON.stringify(manifest, null, 2)}\n`)

    const result = runGenerator("--check-routes", "--output", stale)

    expect(result.status).toBe(1)
    expect(result.stderr).toContain("removed routes")
    expect(result.stderr).toContain("/docs/removed-page")
  })

  /** Write the checked-in manifest with one entry edited, for `--check-routes`. */
  function manifestWith(edit: (routes: Record<string, Record<string, string>>) => void) {
    const manifest = JSON.parse(readFileSync(generatedManifest, "utf8"))
    edit(manifest.routes)
    const directory = mkdtempSync(join(tmpdir(), "b4-lastmod-"))
    temporaryDirectories.push(directory)
    const path = join(directory, "lastmod.generated.json")
    writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`)
    return path
  }

  it("reports a route whose content changed since it was recorded", () => {
    const drifted = manifestWith((routes) => {
      ;(routes["/docs/evals"] as Record<string, string>).sourceDigest = "1".repeat(64)
    })

    const result = runGenerator("--check-routes", "--output", drifted)

    expect(result.status).toBe(1)
    expect(result.stderr).toContain("content changed since it was recorded")
    expect(result.stderr).toContain("/docs/evals")
    expect(result.stderr).toContain("pnpm --dir apps/web seo:lastmod")
  })

  it("reports a record edited by hand", () => {
    // A date moved without regenerating no longer matches its recordDigest.
    const edited = manifestWith((routes) => {
      ;(routes["/docs/evals"] as Record<string, string>).lastModified = "2020-01-01T00:00:00.000Z"
    })

    const result = runGenerator("--check-routes", "--output", edited)

    expect(result.status).toBe(1)
    expect(result.stderr).toContain("/docs/evals")
  })

  it("exempts blog listings, whose content changes with the date alone", () => {
    // A post committed ahead of its date joins /blog on that day with no
    // commit at all; gating that drift would turn every open PR red.
    const drifted = manifestWith((routes) => {
      for (const [route, entry] of Object.entries(routes)) {
        if (route === "/blog" || route.startsWith("/blog/tags/"))
          entry.sourceDigest = "1".repeat(64)
      }
    })

    const result = runGenerator("--check-routes", "--output", drifted)

    expect(result.stderr).toBe("")
    expect(result.status).toBe(0)
  })

  it("preserves a timestamp while the sources behind a route are unchanged", () => {
    const directory = mkdtempSync(join(tmpdir(), "b4-lastmod-"))
    temporaryDirectories.push(directory)
    const output = join(directory, "lastmod.generated.json")

    expect(runGenerator("--output", output).status).toBe(0)
    const first = JSON.parse(readFileSync(output, "utf8"))

    expect(runGenerator("--output", output).status).toBe(0)
    const second = JSON.parse(readFileSync(output, "utf8"))

    // This is the property that forces the manifest to stay committed: the
    // file is the only record of when a route last changed, so a regeneration
    // over an existing manifest must carry its timestamps forward unchanged.
    expect(second).toEqual(first)
  })

  it("generates timestamps for new content state without consulting Git history", () => {
    const directory = mkdtempSync(join(tmpdir(), "b4-lastmod-"))
    temporaryDirectories.push(directory)
    const output = join(directory, "lastmod.generated.json")
    const startedAt = Date.now()
    const result = spawnSync(process.execPath, [generator, "--output", output], {
      cwd: appRoot,
      encoding: "utf8",
      env: { ...process.env, PATH: "" },
    })
    const finishedAt = Date.now()

    expect(result.status).toBe(0)

    const manifest = JSON.parse(readFileSync(output, "utf8"))
    const generatedTimestamp = Date.parse(manifest.routes["/"].lastModified)

    expect(generatedTimestamp).toBeGreaterThanOrEqual(startedAt)
    expect(generatedTimestamp).toBeLessThanOrEqual(finishedAt)
  })

  it("regenerates every Git-dated entry identically from the same commit", () => {
    // Determinism: the dates come from commits, not the clock, so two fresh
    // runs agree on every route whose sources are committed. Routes with
    // uncommitted edits fall back to the generation time and are excluded.
    const directory = mkdtempSync(join(tmpdir(), "b4-lastmod-"))
    temporaryDirectories.push(directory)
    const first = join(directory, "first.json")
    const second = join(directory, "second.json")
    const startedAt = Date.now()

    expect(runGenerator("--output", first).status).toBe(0)
    expect(runGenerator("--output", second).status).toBe(0)

    const firstRoutes = JSON.parse(readFileSync(first, "utf8")).routes
    const secondRoutes = JSON.parse(readFileSync(second, "utf8")).routes
    const dated = Object.keys(firstRoutes).filter(
      (route) => Date.parse(firstRoutes[route].lastModified) < startedAt,
    )

    expect(dated.length).toBeGreaterThan(0)
    for (const route of dated) expect(secondRoutes[route], route).toEqual(firstRoutes[route])
  })

  describe("Git-derived dates", () => {
    const gitEnvironment = {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
    }
    const git = (cwd: string, args: string[], committerDate?: string) => {
      const result = spawnSync("git", args, {
        cwd,
        encoding: "utf8",
        env: committerDate
          ? {
              ...gitEnvironment,
              GIT_COMMITTER_DATE: committerDate,
              GIT_AUTHOR_DATE: committerDate,
            }
          : gitEnvironment,
      })
      expect(result.status, result.stderr).toBe(0)
      return result.stdout
    }
    const commit = (cwd: string, file: string, content: string, committerDate: string) => {
      writeFileSync(join(cwd, file), content)
      git(cwd, ["add", "--", file])
      git(cwd, ["commit", "-q", "-m", `edit ${file}`], committerDate)
    }
    const historyOf = (directory: string, paths: string[]) => {
      const history = generatorModule.readGitHistory(directory, paths)
      if (history === undefined) throw new Error(`no Git history for ${directory}`)
      return history
    }
    const repository = () => {
      const directory = mkdtempSync(join(tmpdir(), "b4-lastmod-git-"))
      temporaryDirectories.push(directory)
      git(directory, ["init", "-q", "-b", "main"])
      commit(directory, "a.mdx", "a1", "2026-01-02T03:04:05-07:00")
      commit(directory, "b.mdx", "b1", "2026-02-01T00:00:00Z")
      commit(directory, "a.mdx", "a2", "2026-03-04T05:06:07+02:00")
      return directory
    }

    it("dates each file by the committer date of its newest commit, in UTC", () => {
      const history = historyOf(repository(), ["a.mdx", "b.mdx"])

      expect(history.dates.get("a.mdx")).toBe("2026-03-04T03:06:07.000Z")
      expect(history.dates.get("b.mdx")).toBe("2026-02-01T00:00:00.000Z")
      expect(generatorModule.committedLastModified(["a.mdx", "b.mdx"], history)).toBe(
        "2026-03-04T03:06:07.000Z",
      )
      expect(generatorModule.committedLastModified(["b.mdx"], history)).toBe(
        "2026-02-01T00:00:00.000Z",
      )
    })

    it("is deterministic for the same commit", () => {
      const directory = repository()

      expect(generatorModule.readGitHistory(directory, ["a.mdx", "b.mdx"])).toEqual(
        generatorModule.readGitHistory(directory, ["b.mdx", "a.mdx"]),
      )
    })

    it("declines to date a route with uncommitted or untracked sources", () => {
      const directory = repository()
      writeFileSync(join(directory, "b.mdx"), "b2 (uncommitted)")
      writeFileSync(join(directory, "c.mdx"), "new page")
      const history = historyOf(directory, ["a.mdx", "b.mdx", "c.mdx"])

      expect(generatorModule.committedLastModified(["a.mdx"], history)).toBe(
        "2026-03-04T03:06:07.000Z",
      )
      expect(generatorModule.committedLastModified(["a.mdx", "b.mdx"], history)).toBeUndefined()
      expect(generatorModule.committedLastModified(["c.mdx"], history)).toBeUndefined()
    })

    it("declines to date anything a shallow clone's boundary commit claims", () => {
      // A depth-1 clone reports its only commit as adding every file, which
      // would date every page to the tip. The fallback must win instead.
      const source = repository()
      const directory = mkdtempSync(join(tmpdir(), "b4-lastmod-shallow-"))
      temporaryDirectories.push(directory)
      const clone = join(directory, "clone")
      git(directory, ["clone", "-q", "--depth", "1", `file://${source}`, clone])
      expect(git(clone, ["rev-parse", "--is-shallow-repository"]).trim()).toBe("true")

      const history = historyOf(clone, ["a.mdx", "b.mdx"])

      expect(history.dates.get("a.mdx")).toBeUndefined()
      expect(generatorModule.committedLastModified(["a.mdx"], history)).toBeUndefined()
      expect(generatorModule.committedLastModified(["b.mdx"], history)).toBeUndefined()
    })

    it("trusts a real commit newer than a shallow boundary", () => {
      const log = [
        "\x1eaaaa 1700000000",
        "a.mdx",
        "",
        "\x1ebbbb 1600000000",
        "a.mdx",
        "b.mdx",
      ].join("\n")
      const dates = generatorModule.commitDatesFromLog(log, new Set(["bbbb"]))

      expect(dates.get("a.mdx")).toBe(new Date(1_700_000_000_000).toISOString())
      expect(dates.get("b.mdx")).toBeUndefined()
    })

    it("returns no history when Git is unavailable", () => {
      const directory = mkdtempSync(join(tmpdir(), "b4-lastmod-nogit-"))
      temporaryDirectories.push(directory)

      expect(generatorModule.readGitHistory(directory, ["a.mdx"])).toBeUndefined()
    })

    describe("recorded entries while content is unchanged", () => {
      const at = (directory: string, ...files: string[]) =>
        files.map((file) => join(directory, file))
      const generate = (
        directory: string,
        sourcesByRoute: Map<string, string[]>,
        existingContent = "",
        check = false,
      ): string | undefined =>
        generatorModule.generateManifest({
          root: directory,
          sourcesByRoute,
          existingContent,
          check,
          generationTimestamp: "2026-12-31T00:00:00.000Z",
        })
      const routesOf = (content: string | undefined) => {
        if (content === undefined) throw new Error("no manifest generated")
        return JSON.parse(content).routes
      }
      const site = (directory: string) =>
        new Map([
          ["/docs/a", at(directory, "a.mdx")],
          ["/docs/b", at(directory, "b.mdx")],
        ])

      it("keeps a recorded date after a squash re-dates the unchanged content", () => {
        // A PR records its branch commit dates; the squash merge lands the same
        // content in a newer commit. History now says a later date, but the
        // digest matches, so the PR's recorded date must stand — and --check
        // must agree on main.
        const directory = repository()
        const recorded = generate(directory, site(directory))
        expect(routesOf(recorded)["/docs/a"].lastModified).toBe("2026-03-04T03:06:07.000Z")

        git(directory, [
          "reset",
          "-q",
          "--soft",
          git(directory, ["rev-list", "--max-parents=0", "HEAD"]).trim(),
        ])
        git(directory, ["commit", "-q", "--amend", "-m", "squash"], "2026-06-01T00:00:00Z")
        expect(historyOf(directory, ["a.mdx"]).dates.get("a.mdx")).toBe("2026-06-01T00:00:00.000Z")

        expect(generate(directory, site(directory), recorded)).toBe(recorded)
        expect(generate(directory, site(directory), recorded, true)).toBe(recorded)
      })

      it("dates a changed route from Git and leaves the others alone", () => {
        const directory = repository()
        const recorded = generate(directory, site(directory))
        commit(directory, "b.mdx", "b2", "2026-07-01T00:00:00Z")

        const regenerated = routesOf(generate(directory, site(directory), recorded))

        expect(regenerated["/docs/b"].lastModified).toBe("2026-07-01T00:00:00.000Z")
        expect(regenerated["/docs/b"].sourceDigest).not.toBe(
          routesOf(recorded)["/docs/b"].sourceDigest,
        )
        expect(regenerated["/docs/a"]).toEqual(routesOf(recorded)["/docs/a"])
      })

      it("is a no-op when regenerated over its own output", () => {
        const directory = repository()
        const first = generate(directory, site(directory))
        const second = generate(directory, site(directory), first)

        expect(second).toBe(first)
        expect(generate(directory, site(directory), second)).toBe(first)
      })

      it("drops a route the site no longer renders", () => {
        const directory = repository()
        const recorded = generate(directory, site(directory))

        const regenerated = routesOf(
          generate(directory, new Map([["/docs/a", at(directory, "a.mdx")]]), recorded),
        )

        expect(Object.keys(regenerated)).toEqual(["/docs/a"])
        expect(regenerated["/docs/a"]).toEqual(routesOf(recorded)["/docs/a"])
      })

      it("fails check mode for changed content that history cannot date", () => {
        const directory = repository()
        const recorded = generate(directory, site(directory))
        writeFileSync(join(directory, "a.mdx"), "a3 (uncommitted)")

        expect(generate(directory, site(directory), recorded, true)).toBeUndefined()
        expect(
          routesOf(generate(directory, site(directory), recorded))["/docs/a"].lastModified,
        ).toBe("2026-12-31T00:00:00.000Z")
      })
    })

    it("dates a blog listing no earlier than its newest post's publication day", () => {
      const history = {
        dates: new Map([["post.mdx", "2026-05-01T12:00:00.000Z"]]),
        dirty: new Set<string>(),
      }

      expect(
        generatorModule.committedLastModified(["post.mdx"], history, "2026-05-10T00:00:00.000Z"),
      ).toBe("2026-05-10T00:00:00.000Z")
      expect(
        generatorModule.committedLastModified(["post.mdx"], history, "2026-04-01T00:00:00.000Z"),
      ).toBe("2026-05-01T12:00:00.000Z")
    })
  })

  it("normalizes Windows-style relative paths before deriving manifest keys", () => {
    expect(generatorModule.normalizeRelativePath("content\\docs\\api\\sdk.mdx")).toBe(
      "content/docs/api/sdk.mdx",
    )
  })

  it("derives home, app and framework metadata from their own component trees", () => {
    expect(
      generatorModule
        .appSourceFiles(appRoot)
        .map((source: string) => source.slice(appRoot.length + 1)),
    ).toEqual(
      expect.arrayContaining([
        "app/app/page.tsx",
        "app/components/app-landing/AppLanding.tsx",
        "app/components/app-landing/copy.tsx",
      ]),
    )
    expect(
      generatorModule
        .frameworkSourceFiles(appRoot)
        .map((source: string) => source.slice(appRoot.length + 1)),
    ).toEqual(
      expect.arrayContaining([
        "app/framework/page.tsx",
        "app/components/framework/FrameworkHome.tsx",
        "app/components/framework/capabilities.ts",
      ]),
    )
    const home: readonly string[] = generatorModule
      .homepageSourceFiles(appRoot)
      .map((source: string) => source.slice(appRoot.length + 1))
    expect(home[0]).toBe("app/page.tsx")
    expect(home.length).toBeGreaterThan(1)
    for (const source of home.slice(1)) expect(source).toMatch(/^app\/components\/home\/.+\.tsx$/)
  })

  it("preserves a generated timestamp when the source digest still matches", () => {
    expect(
      generatorModule.selectLastModified(
        {
          lastModified: "2026-08-26T20:23:52.000Z",
          sourceDigest: "same-content",
          recordDigest: generatorModule.recordDigest(
            "/docs/example",
            "2026-08-26T20:23:52.000Z",
            "same-content",
          ),
        },
        "/docs/example",
        "same-content",
        "2026-08-31T23:34:54.000Z",
      ),
    ).toBe("2026-08-26T20:23:52.000Z")
  })

  it("uses the current generation timestamp when the source digest changes", () => {
    expect(
      generatorModule.selectLastModified(
        {
          lastModified: "2026-08-26T20:23:52.000Z",
          sourceDigest: "old-content",
          recordDigest: generatorModule.recordDigest(
            "/docs/example",
            "2026-08-26T20:23:52.000Z",
            "old-content",
          ),
        },
        "/docs/example",
        "new-content",
        "2026-08-31T23:34:54.000Z",
      ),
    ).toBe("2026-08-31T23:34:54.000Z")
  })

  it("uses the current generation timestamp when the preserved timestamp is malformed", () => {
    expect(
      generatorModule.selectLastModified(
        {
          lastModified: "not-a-date",
          sourceDigest: "same-content",
          recordDigest: "invalid",
        },
        "/docs/example",
        "same-content",
        "2026-08-31T23:34:54.000Z",
      ),
    ).toBe("2026-08-31T23:34:54.000Z")
  })

  it("recognizes a symlinked direct invocation of the generator", () => {
    const directory = mkdtempSync(join(tmpdir(), "b4-lastmod-"))
    temporaryDirectories.push(directory)
    const symlink = join(directory, "generate-seo-lastmod.mjs")
    symlinkSync(generator, symlink)

    expect(generatorModule.isDirectExecution(symlink, generator)).toBe(true)
  })

  it("fails check mode for a stale target without changing the checked-in manifest", () => {
    const originalManifest = readFileSync(generatedManifest, "utf8")
    const directory = mkdtempSync(join(tmpdir(), "b4-lastmod-"))
    temporaryDirectories.push(directory)
    const staleManifest = join(directory, "lastmod.generated.json")
    writeFileSync(staleManifest, "stale\n")

    const result = runGenerator("--as-of", "2026-08-26", "--check", "--output", staleManifest)

    expect(result.status).toBe(1)
    expect(result.stderr).toContain("SEO last-modified manifest is stale")
    expect(result.stderr).toContain("pnpm --dir apps/web seo:lastmod --as-of 2026-08-26")
    expect(readFileSync(generatedManifest, "utf8")).toBe(originalManifest)
  })

  it("fails check mode when a preserved timestamp is moved into the future", () => {
    const directory = mkdtempSync(join(tmpdir(), "b4-lastmod-"))
    temporaryDirectories.push(directory)
    const tamperedManifest = join(directory, "lastmod.generated.json")
    const manifest = JSON.parse(readFileSync(generatedManifest, "utf8"))
    manifest.routes["/"].lastModified = "2099-01-01T00:00:00.000Z"
    manifest.routes["/"].recordDigest = generatorModule.recordDigest(
      "/",
      manifest.routes["/"].lastModified,
      manifest.routes["/"].sourceDigest,
    )
    writeFileSync(tamperedManifest, `${JSON.stringify(manifest, null, 2)}\n`)

    const result = runGenerator("--check", "--output", tamperedManifest)

    expect(result.status).toBe(1)
    expect(result.stderr).toContain("SEO last-modified manifest is stale")
  })

  it("uses the explicit as-of date when checking the checked-in manifest", () => {
    const beforeJune = runGenerator("--as-of", "2026-05-18", "--check")

    expect(beforeJune.status).toBe(1)
    expect(beforeJune.stderr).toContain("SEO last-modified manifest is stale")
  })
})

it("dates API member changes locally and summary changes on their listing pages", () => {
  const dir = mkdtempSync(join(tmpdir(), "b4-api-lastmod-"))
  temporaryDirectories.push(dir)
  const href = "/docs/api/sdk/~/testing"
  const entry = { href, importPath: "@b4run/sdk/testing" }
  const symbol = {
    href: `${href}/scenarios`,
    file: "detail.json",
    importPath: entry.importPath,
    summary: "Scenarios",
  }
  const other = { ...symbol, href: `${href}/another`, file: "another.json" }
  writeFileSync(join(dir, other.file), "{}")
  const digests = (summary: string, signature: string) => {
    writeFileSync(
      join(dir, "index.json"),
      JSON.stringify({
        entries: [entry],
        symbols: [{ ...symbol, summary }, other],
      }),
    )
    writeFileSync(join(dir, symbol.file), JSON.stringify({ members: [{ signature }] }))
    const sources = new Map()
    generatorModule.addApiSources(sources, dir)
    return new Map(
      [...sources].map(([route, files]) => [route, generatorModule.sourceDigest(files, dir)]),
    )
  }
  const original = digests("One", "a")
  const changed = (next: typeof original) =>
    [...original.keys()].filter((route) => original.get(route) !== next.get(route)).sort()
  expect(changed(digests("One", "b"))).toEqual([symbol.href])
  expect(changed(digests("Two", "a"))).toEqual(["/docs/api", "/docs/api/sdk", href, symbol.href])
})
