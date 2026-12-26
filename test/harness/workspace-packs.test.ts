import { join } from "node:path"
import { describe, expect, test } from "vitest"

import { packRegistryPackages } from "./workspace-packs.ts"

const packages = [
  { name: "@b4run/sdk", version: "0.1.0" },
  { name: "create-b4-app", version: "0.1.0" },
]
const packs = join(process.cwd(), "packs")
const sdk = { ...packages[0], filename: join(packs, "b4run-sdk-0.1.0.tgz") }
const creator = { ...packages[1], filename: join(packs, "create-b4-app-0.1.0.tgz") }

describe("test registry packs", () => {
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
