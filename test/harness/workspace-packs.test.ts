import { join } from "node:path"
import { describe, expect, test, vi } from "vitest"

import { packRegistryPackages } from "./workspace-packs.ts"

const packages = [
  { name: "@b4run/sdk", version: "0.1.0" },
  { name: "create-b4-app", version: "0.1.0" },
]
const packs = join(process.cwd(), "packs")
const sdk = { ...packages[0], filename: join(packs, "b4run-sdk-0.1.0.tgz") }
const creator = { ...packages[1], filename: join(packs, "create-b4-app-0.1.0.tgz") }

describe("test registry packs", () => {
  test("builds the same inventory serially before a fresh scaffolder pack", async () => {
    const run = vi
      .fn()
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(JSON.stringify([creator, sdk]))
    const files = await packRegistryPackages(packages, packs, run, { build: true })
    const filters = ["--filter", "@b4run/sdk", "--filter", "create-b4-app"]
    expect(run).toHaveBeenCalledTimes(2)
    expect(run).toHaveBeenNthCalledWith(1, [
      ...filters,
      "--workspace-concurrency=1",
      "run",
      "build",
    ])
    expect(run).toHaveBeenNthCalledWith(2, [
      ...filters,
      "pack",
      "--recursive",
      "--workspace-concurrency=1",
      "--json",
      "--pack-destination",
      packs,
    ])
    expect(files.map(({ tarballPath }) => tarballPath)).toEqual([sdk.filename, creator.filename])
  })

  test("a failed build cannot fall through to packing old output", async () => {
    const run = vi.fn().mockRejectedValue(new Error("failed build"))
    await expect(packRegistryPackages(packages, packs, run, { build: true })).rejects.toThrow(
      "failed build",
    )
    expect(run).toHaveBeenCalledTimes(1)
    expect(run).toHaveBeenCalledWith(expect.arrayContaining(["build"]))
  })

  test("packs the public inventory once and retains caller order across pnpm sorting", async () => {
    let calls = 0
    const files = await packRegistryPackages(packages, packs, async (args) => {
      calls++
      expect(args).toEqual([
        "--filter",
        "@b4run/sdk",
        "--filter",
        "create-b4-app",
        "pack",
        "--recursive",
        "--workspace-concurrency=1",
        "--json",
        "--pack-destination",
        packs,
      ])
      return JSON.stringify([creator, sdk])
    })
    expect(calls).toBe(1)
    expect(files.map(({ tarballPath }) => tarballPath)).toEqual([sdk.filename, creator.filename])
  })

  test.each([
    ["incomplete", [sdk]],
    ["extra", [sdk, creator, creator]],
    ["duplicate", [sdk, sdk]],
    ["different package", [sdk, { ...creator, name: "@unrelated/project" }]],
    ["wrong version", [sdk, { ...creator, version: "0.2.0" }]],
    ["wrong archive", [sdk, { ...creator, filename: sdk.filename }]],
    ["wrong directory", [{ ...sdk, filename: join(packs, "..", "b4run-sdk-0.1.0.tgz") }, creator]],
  ] as const)("rejects %s output before publication", async (_label, rows) => {
    await expect(
      packRegistryPackages(packages, packs, async () => JSON.stringify(rows)),
    ).rejects.toThrow(/pack/)
  })

  test("an empty inventory cannot pack the entire workspace", async () => {
    await expect(
      packRegistryPackages([], packs, async () => {
        throw new Error("unexpected run")
      }),
    ).rejects.toThrow(/empty/)
  })
})
