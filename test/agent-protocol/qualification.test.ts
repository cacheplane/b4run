import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { z } from "zod"
import {
  candidateSchema,
  digest,
  gates,
  group,
  validate,
  verifyCorpus,
  verifyLock,
  verifyLog,
} from "./qualify.ts"

const sha = "a".repeat(40)
const hash = digest("test")
const version = "0.1.2"
function required<T>(item: T | undefined): T {
  if (!item) throw new Error("Missing fixture")
  return item
}
function fixture() {
  const packages = group.map((name) => ({
    name,
    version,
    sha256: digest(name),
    integrity: `sha512-${Buffer.alloc(64, 1).toString("base64")}`,
  }))
  const artifact = {
    b4run: sha,
    b4app: sha,
    packages,
    contracts: { openapi: hash, cddl: hash, corrections: hash, schema: hash, corpus: hash },
    projects: { consumer: hash, basic: hash, navlog: hash, b4app: hash },
  }
  const builds = {
    mac: "mac-1",
    phone: "phone-1",
    hubImage: `sha256:${hash}`,
    minimumClientProtocol: 2,
    minimumVersions: { hub: "0.1.0", mac: "1.0.1", phone: "1.1.1" },
    hubSchema: 2,
    appSchema: 2,
    profile: "b4-v1",
    preview: { id: "dpl_123", sha, url: "https://example.vercel.app" },
  }
  const candidate = digest(JSON.stringify({ artifact, builds }))
  const evidence = Object.entries(gates).map(([gate, [mode, backend]]) => ({
    gate,
    mode,
    backend,
    candidate,
    host: "runner",
    profile: builds.profile,
    scenario: "suite",
    collected: 10,
    skipped: 0,
    passed: 10,
    status: "passed",
    logSha256: hash,
  }))
  return { artifact, builds, evidence }
}
describe("coordinated candidate", () => {
  it("rejects a stale upstream or extension fixture even if dist matches the tarball", () => {
    const cases = (file: string) =>
      JSON.parse(readFileSync(new URL(`./fixtures/${file}.json`, import.meta.url), "utf8"))
    const corpus = { upstream: cases("wire-cases"), b4: cases("b4-wire-cases") }
    expect(() => verifyCorpus(corpus)).not.toThrow()
    for (const field of ["upstream", "b4"])
      expect(() => verifyCorpus({ ...corpus, [field]: [] })).toThrow(/Stale/)
  })
  it("requires independent version floors and credential-free preview identities", () => {
    const m = fixture()
    expect(
      candidateSchema.safeParse({ ...m, builds: { ...m.builds, minimumVersions: {} } }).success,
    ).toBe(false)
    for (const url of [
      "https://user:secret@example.vercel.app",
      "https://example.vercel.app/?bypass=secret",
      "http://example.vercel.app",
    ]) {
      m.builds.preview.url = url
      expect(candidateSchema.safeParse(m).success).toBe(false)
    }
  })
  it("keeps the checked-in schema current", () => {
    expect(
      JSON.parse(readFileSync(new URL("./candidate-schema.json", import.meta.url), "utf8")),
    ).toEqual(z.toJSONSchema(candidateSchema))
  })
  it("requires independent source, contract and package evidence", () => {
    const manifest = fixture()
    expect(() => validate(manifest, fixture().artifact)).not.toThrow()
    for (const change of [
      (m: typeof manifest) => m.artifact.packages.pop(),
      (m: typeof manifest) => {
        m.artifact.packages[0] = required(m.artifact.packages[1])
      },
      (m: typeof manifest) => {
        required(m.artifact.packages[0]).version = "0.1.3"
      },
      (m: typeof manifest) => {
        required(m.artifact.packages[0]).sha256 = digest("old")
      },
      (m: typeof manifest) => {
        m.artifact.contracts.corpus = digest("stale")
      },
      (m: typeof manifest) => {
        m.artifact.b4app = "b".repeat(40)
      },
      (m: typeof manifest) => {
        m.artifact.b4run = "b".repeat(40)
      },
      (m: typeof manifest) => {
        m.builds.mac = "rebuilt"
      },
      (m: typeof manifest) => {
        m.builds.preview.sha = "b".repeat(40)
      },
      (m: typeof manifest) => m.evidence.pop(),
      (m: typeof manifest) => {
        m.evidence[0] = required(m.evidence[1])
      },
    ]) {
      const changed = fixture()
      change(changed)
      expect(() => validate(changed, manifest.artifact)).toThrow()
    }
  })
  it("rejects mixed versions even if the input inventory also has them", () => {
    const m = fixture()
    required(m.artifact.packages[0]).version = "0.1.3"
    expect(() => validate(m, m.artifact)).toThrow(/fixed group/)
  })
  it.each([
    { mode: "fixture" },
    { mode: "simulator" },
    { backend: "sqlite" },
    { host: " " },
    { profile: "" },
    { collected: 0, passed: 0 },
    { passed: 9 },
    { skipped: 1 },
    { status: "blocked" },
    { logSha256: "" },
    { candidate: digest("other") },
  ])("rejects inadequate live proof %o", (patch) => {
    const m = fixture()
    Object.assign(required(m.evidence.find((row) => row.gate === "phone")), patch)
    expect(() => validate(m, m.artifact)).toThrow()
  })
  it("compares a claimed live row with the original runner metadata and nonempty transcript", () => {
    const row = required(
      validate(fixture(), fixture().artifact).evidence.find((r) => r.gate === "phone"),
    )
    const { logSha256, ...header } = row
    for (const [change, body] of [
      [{ mode: "fixture" }, "fixture output"],
      [{ passed: 0 }, "failed"],
      [{}, ""],
    ] as const) {
      const log = Buffer.from(`${JSON.stringify({ ...header, ...change })}\n${body}`)
      expect(() => verifyLog({ ...row, logSha256: digest(log) }, log)).toThrow()
    }
    const log = Buffer.from(`${JSON.stringify(header)}\nrun output`)
    expect(() => verifyLog({ ...row, logSha256: digest(log) }, log)).not.toThrow()
    expect(() => verifyLog({ ...row, logSha256 }, log)).toThrow()
  })
  it("refuses fallback to another archive or nested SDK in a consumer lock", () => {
    const packages = fixture().artifact.packages
    const sdk = required(packages.find((p) => p.name === "@b4run/sdk"))
    const installed = { version, integrity: sdk.integrity }
    const lock = { "node_modules/@b4run/sdk": installed }
    expect(() => verifyLock(packages, lock, [sdk.name])).not.toThrow()
    expect(() => verifyLock(packages, lock, ["@b4run/core"])).toThrow()
    for (const patch of [{ version: "0.1.1" }, { integrity: "different" }, { link: true }]) {
      expect(() =>
        verifyLock(
          packages,
          { ...lock, "node_modules/x/node_modules/@b4run/sdk": { ...installed, ...patch } },
          [sdk.name],
        ),
      ).toThrow()
    }
  })
})
