import { createHash } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { isDeepStrictEqual } from "node:util"
import { z } from "zod"

export const group: string[] = JSON.parse(
  readFileSync(new URL("../../.changeset/config.json", import.meta.url), "utf8"),
).fixed[0]
export function digest(data: string | Buffer) {
  return createHash("sha256").update(data).digest("hex")
}

// Each row is mandatory. The mode and backend are policy, not caller-selected defaults.
export const gates = {
  b4run: ["ci", "managed"],
  b4app: ["ci", "managed"],
  packages: ["packed", "npm"],
  wire: ["integration", "node"],
  native: ["integration", "copilotkit"],
  generic: ["fixture", "generic"],
  lifecycle: ["integration", "node"],
  sqlite: ["process", "sqlite"],
  postgres: ["process", "postgres"],
  storeSqlite: ["integration", "sqlite"],
  storePostgres: ["integration", "postgres"],
  preservation: ["integration", "storage"],
  examples: ["packed", "npm"],
  vercel: ["deployed", "vercel"],
  charts: ["deployed", "kubernetes"],
  coordinator: ["integration", "macos"],
  local: ["live", "model"],
  remote: ["live", "https"],
  websocket: ["live", "wss"],
  mac: ["live", "macos"],
  phone: ["live", "physical-ios"],
  website: ["preview", "vercel"],
} as const

export function verifyCorpus(corpus: { upstream: unknown; b4: unknown }) {
  for (const [name, cases] of [
    ["wire-cases", corpus.upstream],
    ["b4-wire-cases", corpus.b4],
  ] as const) {
    const input = readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8")
    if (!isDeepStrictEqual(JSON.parse(input), cases)) throw new Error(`Stale packed corpus ${name}`)
  }
}

const text = z
  .string()
  .trim()
  .min(1)
  .regex(/^[^\r\n]+$/)
const identifier = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._+-]*$/)
const floor = z.string().regex(/^[0-9]+(?:\.[0-9]+){1,3}$/)
const sha = z.string().regex(/^[a-f0-9]{40}$/)
const hash = z.string().regex(/^[a-f0-9]{64}$/)
const positive = z.int().positive()
const archive = z.strictObject({
  name: z.enum(group),
  version: z.string().regex(/^0\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/),
  sha256: hash,
  integrity: z.string().regex(/^sha512-[A-Za-z0-9+/]{86}==$/),
})
const artifactSchema = z.strictObject({
  b4run: sha,
  b4app: sha,
  packages: z.array(archive).length(21),
  contracts: z.strictObject({
    openapi: hash,
    cddl: hash,
    corrections: hash,
    schema: hash,
    corpus: hash,
  }),
  projects: z.strictObject({ consumer: hash, basic: hash, navlog: hash, b4app: hash }),
})
export type Artifact = z.infer<typeof artifactSchema>
const buildsSchema = z.strictObject({
  mac: text,
  phone: text,
  hubImage: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  minimumClientProtocol: z.literal(2),
  minimumVersions: z.strictObject({ hub: floor, mac: floor, phone: floor }),
  hubSchema: positive,
  appSchema: positive,
  profile: identifier,
  preview: z.strictObject({
    id: identifier,
    sha,
    url: z.url({ protocol: /^https$/ }).regex(/^https:\/\/[a-zA-Z0-9-]+\.vercel\.app\/?$/),
  }),
})
const evidenceSchema = z.strictObject({
  gate: z.enum(Object.keys(gates) as (keyof typeof gates)[]),
  candidate: hash,
  mode: text,
  backend: text,
  host: identifier,
  profile: identifier,
  scenario: text,
  collected: positive,
  skipped: z.int().nonnegative(),
  passed: z.int().nonnegative(),
  status: z.enum(["passed", "failed", "blocked"]),
  logSha256: hash,
})
export const candidateSchema = z.strictObject({
  artifact: artifactSchema,
  builds: buildsSchema,
  evidence: z.array(evidenceSchema).length(Object.keys(gates).length),
})

export function validate(input: unknown, observed: Artifact) {
  const manifest = candidateSchema.parse(input)
  const { artifact, builds, evidence } = manifest
  const names = new Set(artifact.packages.map((p) => p.name))
  if (
    names.size !== 21 ||
    group.length !== 21 ||
    !group.every((name) => names.has(name)) ||
    new Set(artifact.packages.map((p) => p.version)).size !== 1
  )
    throw new Error("Expected one complete fixed group at one version")
  if (
    JSON.stringify(artifact) !== JSON.stringify(artifactSchema.parse(observed)) ||
    builds.preview.sha !== artifact.b4run
  )
    throw new Error("Source, archive, preview, contract or lock drift")
  const id = digest(JSON.stringify({ artifact, builds }))
  for (const [gate, [mode, backend]] of Object.entries(gates)) {
    const row = evidence.find((entry) => entry.gate === gate)
    if (
      !row ||
      row.mode !== mode ||
      row.backend !== backend ||
      row.profile !== builds.profile ||
      row.candidate !== id ||
      row.status !== "passed" ||
      row.skipped !== 0 ||
      row.passed !== row.collected
    )
      throw new Error(`Missing, stale or insufficient evidence for ${gate}`)
  }
  return manifest
}

type Installed = { version?: string; integrity?: string; link?: boolean; name?: string }
export function verifyLock(
  packages: Artifact["packages"],
  entries: Record<string, Installed>,
  required: string[],
) {
  for (const name of required)
    if (!entries[`node_modules/${name}`]) throw new Error(`Missing ${name}`)
  for (const [path, entry] of Object.entries(entries)) {
    const name = path.split("node_modules/").at(-1) ?? ""
    if (
      !name.startsWith("@b4run/") &&
      name !== "create-b4-app" &&
      !entry.name?.startsWith("@b4run/")
    )
      continue
    const pkg = packages.find((p) => p.name === name)
    if (
      !pkg ||
      entry.link ||
      entry.version !== pkg.version ||
      entry.integrity !== pkg.integrity ||
      (entry.name && entry.name !== name)
    )
      throw new Error(`Unqualified package at ${path}`)
  }
}

export function verifyLog(row: z.infer<typeof evidenceSchema>, log: Buffer) {
  const { logSha256, ...expected } = row
  const newline = log.indexOf(10)
  if (
    digest(log) !== logSha256 ||
    newline < 1 ||
    !log
      .subarray(newline + 1)
      .toString()
      .trim() ||
    !isDeepStrictEqual(JSON.parse(log.subarray(0, newline).toString()), expected)
  ) {
    throw new Error(`Missing or stale runner evidence for ${row.gate}`)
  }
}

function read(file: string) {
  return JSON.parse(readFileSync(file, "utf8"))
}
async function main([command, output, app]: string[]) {
  if (command === "schema") {
    writeFileSync(
      "test/agent-protocol/candidate-schema.json",
      `${JSON.stringify(z.toJSONSchema(candidateSchema), null, 2)}\n`,
    )
    return
  }
  if (!command || !output || !app || !["collect", "check"].includes(command))
    throw new Error("Expected collect|check <private-directory> <b4app-checkout>")
  const dir = resolve(output)
  const { collect, observe } = await import("./packed.ts")
  if (command === "collect") await collect(dir, resolve(app))
  const { artifact, blockers } = observe(dir, resolve(app))
  const observed = artifactSchema.parse(artifact)
  const file = join(dir, "candidate.json")
  if (command === "collect") {
    writeFileSync(
      file,
      `${JSON.stringify({ artifact: observed, builds: null, evidence: [] }, null, 2)}\n`,
      { flag: "wx" },
    )
    console.log("Recorded packed rehearsal in", dir)
  }
  if (blockers.length)
    throw new Error(`Cross-repository qualification blocked:\n${blockers.join("\n")}`)
  if (command === "collect") return
  const input = read(file)
  const builds = buildsSchema.parse(input.builds)
  console.log("Evidence candidate SHA-256", digest(JSON.stringify({ artifact: observed, builds })))
  const { evidence } = validate(input, observed)
  for (const row of evidence) {
    const log = readFileSync(join(dir, `${row.gate}.log`))
    verifyLog(row, log)
  }
  console.log("Candidate evidence validated. Release approval is separate.")
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
