import { createHash, X509Certificate } from "node:crypto"
import * as defaultFileSystem from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { snapshotJson } from "./adapter-normalize.mjs"
import {
  HISTORICAL_0155_INCIDENT,
  parseHistoricalPublicationRecord,
} from "./historical-publication-record.mjs"
import { assertPreparedTarballPayload } from "./limits.mjs"
import { BOOTSTRAP_TOKEN_VARIABLE, validateBootstrapToken } from "./npm-bootstrap.mjs"
import { isExactSemver, parseSemver } from "./semver.mjs"

const PUBLIC_REGISTRY_ORIGIN = "https://registry.npmjs.org"
const PROVENANCE_PREDICATE_TYPE = "https://slsa.dev/provenance/v1"
const PUBLISH_PREDICATE_TYPE = "https://github.com/npm/attestation/tree/main/specs/publish/v0.1"
const PROVENANCE_BUILD_TYPE =
  "https://slsa-framework.github.io/github-actions-buildtypes/workflow/v1"
const GITHUB_HOSTED_BUILDER = "https://github.com/actions/runner/github-hosted"
const EXPECTED_REPOSITORY = "https://github.com/cacheplane/b4run"
const STATEMENT_TYPE = "https://in-toto.io/Statement/v1"
const DSSE_PAYLOAD_TYPE = "application/vnd.in-toto+json"
const SHA_PATTERN = /^[0-9a-f]{40}$/u
const SHA512_PATTERN = /^[0-9a-f]{128}$/u
const POSITIVE_DECIMAL_PATTERN = /^[1-9][0-9]{0,19}$/u
const PACKAGE_NAME_PATTERN =
  /^(?:@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*|[a-z0-9][a-z0-9._-]*)$/u
const UTF8_DECODER = new TextDecoder("utf-8", { fatal: true })
const AUDIT_ROOT_FIELDS = Object.freeze(["invalid", "missing", "verified"])
const VERIFIED_FIELDS = Object.freeze([
  "name",
  "version",
  "location",
  "registry",
  "attestations",
  "attestationBundles",
])
const EXPECTED_NPM_VERSION = "11.17.0"
const TRANSIENT_AUDIT_CODES = new Set([
  "ETIMEDOUT",
  "ECONNRESET",
  "EAI_AGAIN",
  "E429",
  "E500",
  "E502",
  "E503",
  "E504",
])

const DIAGNOSTIC_AUDIT_CODES = new Set([
  ...TRANSIENT_AUDIT_CODES,
  "ETARGET",
  "E404",
  "E401",
  "E403",
  "EOTP",
  "EINTEGRITY",
])

export const NPM_AUDIT_OUTPUT_MAX_BYTES = 2 * 1024 * 1024
export const NPM_AUDIT_VERIFIER = `npm-audit-signatures@${EXPECTED_NPM_VERSION}`

export function parseNpmAuditSignatures(output, { entry, candidate } = {}) {
  const identity = validateAuditContext(entry, candidate)
  const audit = parseAuditOutput(output)

  const sameName = audit.verified.filter((item) => item?.name === identity.entry.name)
  if (sameName.length === 0) return deepFreeze({ status: "pending" })
  if (sameName.length !== 1) {
    throw new Error(`npm audit signatures contains duplicate ${identity.entry.name}`)
  }
  const verified = sameName[0]
  assertExactFields(verified, VERIFIED_FIELDS, "npm audit signatures verified entry")
  if (
    verified.name !== identity.entry.name ||
    verified.version !== identity.entry.version ||
    verified.location !== `node_modules/${identity.entry.name}`
  ) {
    throw new Error(
      `npm audit signatures did not verify exact ${identity.entry.name}@${identity.entry.version}`,
    )
  }
  assertPublicRegistry(verified.registry)
  validateAttestationDescriptor(verified.attestations, identity)
  // npm 11 populates attestationBundles only after its built-in signature and Sigstore checks.
  // Decode the already-verified signed payload only to bind its release identity.
  const statement = verifiedProvenanceStatement(verified.attestationBundles, identity)
  const provenance = validateProvenanceStatement(statement, identity)
  return deepFreeze({
    status: "verified",
    signature: { status: "valid", verifier: NPM_AUDIT_VERIFIER },
    provenance,
  })
}

/** Verify the exact incident's remaining official npm proof without asserting a fresh keyed publish signature. */
export function parseHistoricalNpmAuditResult(commandResult, context = {}) {
  const { stdout, exitCode, stderr } = snapshotJson(commandResult)
  const { entry, candidate, manifest, npmVersion } = snapshotJson(context)
  // Preserve an owned parsed record's identity after rejecting every input accessor.
  const record = Object.getOwnPropertyDescriptor(context, "record")?.value
  if (
    npmVersion !== EXPECTED_NPM_VERSION ||
    exitCode !== 0 ||
    (stderr !== undefined && typeof stderr !== "string")
  ) {
    throw new Error("Historical npm verification requires successful official npm 11.17.0 output")
  }
  const admitted = parseHistoricalPublicationRecord(record, { manifest })
  const identity = validateAuditContext(entry, candidate)
  const incident = HISTORICAL_0155_INCIDENT
  if (
    identity.entry.name !== incident.exceptionalPackage ||
    identity.entry.version !== incident.version ||
    identity.candidate.commitSha !== incident.commitSha
  )
    throw new Error("Historical npm incident identity differs")
  const sealedEntry = manifest.packages.find((row) => row.name === incident.exceptionalPackage)
  if (Object.entries(sealedEntry).some(([key, value]) => identity.entry[key] !== value))
    throw new Error("Historical npm manifest entry differs")
  const audit = parseAuditOutput(stdout)
  if (audit.verified.length !== 1)
    throw new Error("Historical npm audit requires exactly one verified package")
  const verified = audit.verified[0]
  assertExactFields(verified, VERIFIED_FIELDS, "historical npm verified entry")
  if (
    verified.name !== identity.entry.name ||
    verified.version !== identity.entry.version ||
    verified.location !== `node_modules/${identity.entry.name}`
  )
    throw new Error("Historical npm verified package differs")
  assertPublicRegistry(verified.registry)
  validateAttestationDescriptor(verified.attestations, identity)
  const statement = verifiedProvenanceStatement(verified.attestationBundles, identity, {
    historical: true,
  })
  const provenance = validateProvenanceStatement(statement, identity)
  return deepFreeze({
    kind: "historical-provenance",
    policyRevision: admitted.policyRevision,
    recordSha256: admitted.sha256,
    originalReceiptSha256: incident.originalReceiptSha256,
    officialOutputSha256: createHash("sha256").update(stdout).digest("hex"),
    provenanceBundleSha256: createHash("sha256")
      .update(JSON.stringify(verified.attestationBundles[0]))
      .digest("hex"),
    keyedPublish: { status: "unavailable" },
    provenance,
    verifier: NPM_AUDIT_VERIFIER,
  })
}

/** Parse one successful official incident command, preserving full ordinary proof when available. */
export function parseIncidentNpmAuditResult(commandResult, context = {}) {
  const result = snapshotJson(commandResult)
  const snapshot = snapshotJson(context)
  const record = Object.getOwnPropertyDescriptor(context, "record")?.value
  const admitted = parseHistoricalPublicationRecord(record, { manifest: snapshot.manifest })
  const incident = HISTORICAL_0155_INCIDENT
  if (
    result.exitCode !== 0 ||
    (result.stderr !== undefined && typeof result.stderr !== "string") ||
    snapshot.npmVersion !== EXPECTED_NPM_VERSION ||
    snapshot.entry?.name !== incident.exceptionalPackage ||
    snapshot.entry?.version !== incident.version ||
    snapshot.candidate?.commitSha !== incident.commitSha
  )
    throw new Error("Historical npm incident identity or successful command differs")
  const entry = snapshot.manifest.packages.find(
    (entry) => entry.name === incident.exceptionalPackage,
  )
  if (Object.entries(entry).some(([key, value]) => snapshot.entry[key] !== value))
    throw new Error("Historical npm manifest entry differs")
  const audit = parseAuditOutput(result.stdout)
  if (audit.verified.length !== 1)
    throw new Error("Historical npm audit requires exactly one verified package")
  if (audit.verified[0]?.attestationBundles?.length === 2) {
    const proof = parseNpmAuditSignatures(result.stdout, snapshot)
    if (proof.status !== "verified") throw new Error("Ordinary incident proof is incomplete")
    return proof
  }
  return parseHistoricalNpmAuditResult(commandResult, { ...snapshot, record: admitted })
}

function parseAuditOutput(output) {
  if (
    typeof output !== "string" ||
    Buffer.byteLength(output, "utf8") < 1 ||
    Buffer.byteLength(output, "utf8") > NPM_AUDIT_OUTPUT_MAX_BYTES
  ) {
    throw new Error("npm audit signatures output is missing or exceeds its byte limit")
  }
  let audit
  try {
    audit = snapshotJson(JSON.parse(output))
  } catch (error) {
    throw new Error("npm audit signatures output is malformed", { cause: error })
  }
  assertExactFields(audit, AUDIT_ROOT_FIELDS, "npm audit signatures output")
  if (
    !Array.isArray(audit.invalid) ||
    !Array.isArray(audit.missing) ||
    !Array.isArray(audit.verified)
  ) {
    throw new Error("npm audit signatures output is malformed")
  }
  if (audit.invalid.length > 0) {
    throw new Error(
      `npm audit signatures reported invalid evidence for ${auditNames(audit.invalid)}`,
    )
  }
  if (audit.missing.length > 0) {
    throw new Error(
      `npm audit signatures reported missing signatures for ${auditNames(audit.missing)}`,
    )
  }

  return audit
}

export async function createNpmAuditVerifier({
  runNpm,
  fileSystem = defaultFileSystem,
  environment = process.env,
  signal,
  bootstrap,
  log = () => {},
} = {}) {
  if (
    typeof runNpm !== "function" ||
    typeof log !== "function" ||
    environment === null ||
    Array.isArray(environment) ||
    typeof environment !== "object" ||
    !isAbortSignal(signal)
  ) {
    throw new TypeError("npm audit verifier dependencies are invalid")
  }
  for (const method of ["mkdir", "mkdtemp", "readFile", "readdir", "realpath", "rm", "writeFile"]) {
    if (typeof fileSystem?.[method] !== "function") {
      throw new TypeError(`npm audit verifier file system must expose ${method}`)
    }
  }
  // The explicit first-publication credential. It is validated before any directory exists,
  // it reaches only the publish home as a literal environment reference (never the value), and
  // it is exported only by publisherEnvironment(), which only `npm publish` receives.
  const bootstrapToken = validateBootstrapOption(bootstrap)

  const createdRoot = await fileSystem.mkdtemp(path.join(os.tmpdir(), "b4-npm-audit-"))
  let root
  try {
    root = await fileSystem.realpath(createdRoot)
  } catch (error) {
    await fileSystem.rm(createdRoot, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
  const auditHome = path.join(root, "audit-home")
  const auditCache = path.join(root, "audit-cache")
  const publishHome = path.join(root, "publish-home")
  const publishCache = path.join(root, "publish-cache")
  const consumersRoot = path.join(root, "consumers")
  const consumers = new Map()
  let disposed = false
  let disposal
  const batches = new Set()
  try {
    await Promise.all(
      [auditHome, auditCache, publishHome, publishCache, consumersRoot].map((directory) =>
        fileSystem.mkdir(directory, { mode: 0o700 }),
      ),
    )
    await Promise.all([
      writeEmptyNpmConfigs(fileSystem, auditHome),
      writeEmptyNpmConfigs(fileSystem, publishHome, {
        userconfig:
          bootstrapToken === null
            ? ""
            : `//registry.npmjs.org/:_authToken=\${${BOOTSTRAP_TOKEN_VARIABLE}}\n`,
      }),
    ])
    const auditEnvironment = npmEnvironment(environment, {
      home: auditHome,
      cache: auditCache,
      preserveOidc: false,
      // Revalidate cached metadata so retries can observe newly published versions.
      additionalEnvironment: { npm_config_prefer_online: "true" },
    })
    const versionResult = await runNpm("npm", ["--version"], {
      cwd: auditHome,
      env: auditEnvironment,
      signal,
    })
    assertNpm11Version(versionResult?.stdout)

    const runAudit = async (options) => {
      try {
        return await runNpm(
          "npm",
          ["audit", "signatures", "--no-package-lock", "--json", "--include-attestations"],
          { ...options, env: auditEnvironment, signal, acceptedExitCodes: [0, 1] },
        )
      } catch {
        // Runner errors can contain subprocess output or nested credential-bearing causes.
        auditFailure(log, auditDiagnostic(undefined), "command-failure")
      }
    }

    const verifySingle = async ({ entry, candidate }, parse, single, consumerKey = entry.name) => {
      if (disposed) throw new Error("npm audit verifier has been disposed")
      const identity = validateAuditContext(entry, candidate)
      let consumer = consumers.get(consumerKey)
      if (consumer === undefined) {
        const directory = path.join(
          consumersRoot,
          `package-${String(consumers.size + 1).padStart(2, "0")}`,
        )
        const packageDirectory = path.join(
          directory,
          "node_modules",
          ...identity.entry.name.split("/"),
        )
        await fileSystem.mkdir(packageDirectory, { recursive: true, mode: 0o700 })
        const rootPackageJson = Buffer.from(
          `${JSON.stringify({
            name: "b4-release-audit-consumer",
            version: "0.0.0",
            private: true,
            dependencies: { [identity.entry.name]: identity.entry.version },
          })}\n`,
          "utf8",
        )
        const targetPackageJson = Buffer.from(
          `${JSON.stringify({
            name: identity.entry.name,
            version: identity.entry.version,
          })}\n`,
          "utf8",
        )
        const rootPackageJsonPath = path.join(directory, "package.json")
        const targetPackageJsonPath = path.join(packageDirectory, "package.json")
        await Promise.all([
          fileSystem.writeFile(rootPackageJsonPath, rootPackageJson, {
            flag: "wx",
            mode: 0o600,
          }),
          fileSystem.writeFile(targetPackageJsonPath, targetPackageJson, {
            flag: "wx",
            mode: 0o600,
          }),
        ])
        consumer = {
          directory,
          packageDirectory,
          rootPackageJson,
          rootPackageJsonPath,
          targetPackageJson,
          targetPackageJsonPath,
          version: identity.entry.version,
        }
        consumers.set(consumerKey, consumer)
      }
      if (consumer.version !== identity.entry.version) {
        throw new Error(`npm audit consumer identity changed for ${identity.entry.name}`)
      }
      await assertSyntheticAuditTree(fileSystem, consumer, identity.entry.name)
      const auditResult = await runAudit({ cwd: consumer.directory })
      await assertSyntheticAuditTree(fileSystem, consumer, identity.entry.name)
      return classifyAuditResult(auditResult, parse, single, log, identity.entry)
    }

    const verifyIncident = (input, preferOrdinary) => {
      if (disposed) throw new Error("npm audit verifier has been disposed")
      signal.throwIfAborted()
      const snapshot = snapshotJson(input)
      const admitted = parseHistoricalPublicationRecord(
        Object.getOwnPropertyDescriptor(input, "record").value,
        { manifest: snapshot.manifest },
      )
      const { sha256: _recordSha256, ...record } = admitted
      const context = deepFreeze({ ...snapshot, record })
      const work = (async () => {
        const proof = await verifySingle(
          context,
          (_output, result) =>
            (preferOrdinary ? parseIncidentNpmAuditResult : parseHistoricalNpmAuditResult)(result, {
              ...context,
              npmVersion: EXPECTED_NPM_VERSION,
            }),
          false,
        )
        if (disposed) throw new Error("npm audit verifier has been disposed")
        signal.throwIfAborted()
        return proof
      })()
      batches.add(work)
      work.then(
        () => batches.delete(work),
        () => batches.delete(work),
      )
      return work
    }

    return {
      root,
      publisherEnvironment({ candidate } = {}) {
        if (disposed) throw new Error("npm audit verifier has been disposed")
        const provenanceEnvironment = validatePublisherProvenanceEnvironment(environment, candidate)
        return npmEnvironment(environment, {
          home: publishHome,
          cache: publishCache,
          preserveOidc: true,
          additionalEnvironment: {
            ...provenanceEnvironment,
            ...(bootstrapToken === null ? {} : { [BOOTSTRAP_TOKEN_VARIABLE]: bootstrapToken }),
          },
        })
      },
      verifyPackages(input) {
        const work = (async () => {
          if (disposed) throw new Error("npm audit verifier has been disposed")
          const identities = validateBatchContext(input)
          if (typeof fileSystem.lstat !== "function") {
            throw new TypeError("npm audit batch file system must expose lstat")
          }
          const active = () => {
            if (disposed) throw new Error("npm audit verifier has been disposed")
            signal.throwIfAborted()
          }
          active()
          // Each capture gets an empty consumer. Never reuse a prior audit tree or proof.
          const directory = await fileSystem.mkdtemp(path.join(consumersRoot, "batch-"))
          active()
          const files = new Map()
          const directories = new Map([[directory, ["node_modules", "package.json"]]])
          const modules = path.join(directory, "node_modules")
          directories.set(modules, [])
          files.set(
            path.join(directory, "package.json"),
            Buffer.from(
              `${JSON.stringify({
                name: "b4-release-audit-consumer",
                version: "0.0.0",
                private: true,
                dependencies: Object.fromEntries(
                  identities.map(({ entry }) => [entry.name, entry.version]),
                ),
              })}\n`,
            ),
          )
          for (const { entry } of identities) {
            const segments = entry.name.split("/")
            const leaf = path.join(modules, ...segments)
            if (!directories.get(modules).includes(segments[0]))
              directories.get(modules).push(segments[0])
            if (segments.length === 2) {
              const scope = path.join(modules, segments[0])
              if (!directories.has(scope)) directories.set(scope, [])
              directories.get(scope).push(segments[1])
            }
            directories.set(leaf, ["package.json"])
            files.set(
              path.join(leaf, "package.json"),
              Buffer.from(`${JSON.stringify({ name: entry.name, version: entry.version })}\n`),
            )
          }
          for (const directory of directories.keys()) {
            active()
            await fileSystem.mkdir(directory, { recursive: true, mode: 0o700 })
          }
          for (const [file, bytes] of files) {
            active()
            await fileSystem.writeFile(file, bytes, { flag: "wx", mode: 0o600 })
          }
          const assertTree = async () => {
            for (const [file, bytes] of files) {
              if (!(await fileSystem.lstat(file)).isFile()) {
                throw new Error("npm audit batch requires regular file metadata")
              }
              if (
                (await fileSystem.realpath(file)) !== file ||
                !Buffer.from(await fileSystem.readFile(file)).equals(bytes)
              ) {
                throw new Error("npm audit batch consumer identity changed")
              }
            }
            for (const [directory, members] of directories) {
              if (!(await fileSystem.lstat(directory)).isDirectory()) {
                throw new Error("npm audit batch requires real directories")
              }
              if (
                (await fileSystem.realpath(directory)) !== directory ||
                !arraysEqual((await fileSystem.readdir(directory)).sort(), [...members].sort())
              ) {
                throw new Error("npm audit batch consumer identity changed")
              }
            }
          }
          await assertTree()
          active()
          let result
          try {
            result = await runAudit({ cwd: directory })
          } finally {
            await assertTree()
          }
          active()
          return classifyAuditResult(
            result,
            (output) => parseBatchAudit(output, identities),
            false,
            log,
          )
        })()
        batches.add(work)
        work.then(
          () => batches.delete(work),
          () => batches.delete(work),
        )
        return work
      },
      async verifyPackage({ entry, candidate }) {
        const identity = validateAuditContext(entry, candidate)
        return verifySingle(identity, (output) => parseNpmAuditSignatures(output, identity), true)
      },
      /** Capture successful official incident output without asserting historical authority. */
      captureIncidentPackageCommand(input) {
        const work = (async () => {
          if (disposed) throw new Error("npm audit verifier has been disposed")
          signal.throwIfAborted()
          const identity = validateAuditContext(
            ...(() => {
              const context = snapshotJson(input)
              return [context.entry, context.candidate]
            })(),
          )
          if (
            identity.entry.name !== HISTORICAL_0155_INCIDENT.exceptionalPackage ||
            identity.entry.version !== HISTORICAL_0155_INCIDENT.version ||
            identity.candidate.commitSha !== HISTORICAL_0155_INCIDENT.commitSha
          )
            throw new Error("Raw capture requires the exact historical incident")
          const result = await verifySingle(
            identity,
            (output, command) => {
              parseAuditOutput(output)
              if (command.stderr !== undefined && command.stderr !== "")
                throw new Error("Raw capture requires empty diagnostics")
              return deepFreeze({ stdout: output, stderr: "", exitCode: command.exitCode })
            },
            false,
            Symbol("incident capture"),
          )
          if (disposed) throw new Error("npm audit verifier has been disposed")
          signal.throwIfAborted()
          return result
        })()
        batches.add(work)
        work.then(
          () => batches.delete(work),
          () => batches.delete(work),
        )
        return work
      },
      /** Run the official incident command requiring precisely the remaining provenance proof. */
      async verifyHistoricalPackage(input) {
        return verifyIncident(input, false)
      },
      /** Read-only incident observation prefers a complete ordinary proof from the same command. */
      async verifyIncidentPackage(input) {
        return verifyIncident(input, true)
      },
      dispose() {
        if (disposal !== undefined) return disposal
        disposed = true
        disposal = (async () => {
          await Promise.allSettled([...batches])
          consumers.clear()
          await fileSystem.rm(root, { recursive: true, force: true })
        })()
        return disposal
      },
    }
  } catch (error) {
    await fileSystem.rm(root, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
}

// Keep command outcomes separate from proof. Only the publisher's existing single-package
// convergence loop can consume pending; batch callers still require a complete capture.
function classifyAuditResult(result, parse, single, log, entry) {
  const diagnostic = auditDiagnostic(result)
  if (!result || ![0, 1].includes(result.exitCode)) auditFailure(log, diagnostic, "invalid-exit")
  if (
    typeof result.stdout !== "string" ||
    diagnostic.stdoutBytes < 1 ||
    diagnostic.stdoutBytes > NPM_AUDIT_OUTPUT_MAX_BYTES ||
    (result.stderr !== undefined && typeof result.stderr !== "string")
  )
    auditFailure(log, diagnostic, "invalid-output")
  let value
  try {
    value = snapshotJson(JSON.parse(result.stdout))
  } catch {
    auditFailure(log, diagnostic, "malformed-output")
  }
  diagnostic.rootShape =
    value === null
      ? "null"
      : Array.isArray(value)
        ? "array"
        : typeof value === "object"
          ? "object"
          : "primitive"
  if (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.hasOwn(value, "error")
  ) {
    try {
      assertExactFields(value, ["error"], "error envelope")
      assertExactFields(value.error, ["code", "summary", "detail"], "error envelope")
      if (Object.values(value.error).some((field) => typeof field !== "string")) throw new Error()
    } catch {
      auditFailure(log, diagnostic, "invalid-error-envelope")
    }
    diagnostic.rootShape = "error-envelope"
    if (DIAGNOSTIC_AUDIT_CODES.has(value.error.code)) diagnostic.code = value.error.code
    if (result.exitCode !== 1) auditFailure(log, diagnostic, "exit-output-conflict")
    const retryable =
      TRANSIENT_AUDIT_CODES.has(value.error.code) ||
      (single && isExactPropagationError(value.error, entry))
    if (!retryable) auditFailure(log, diagnostic, "fatal-error-envelope")
    if (!single) auditFailure(log, diagnostic, "batch-transient")
    log(Object.freeze({ ...diagnostic, classification: "transient" }))
    return deepFreeze({ status: "pending" })
  }
  if (result.exitCode !== 0) auditFailure(log, diagnostic, "exit-output-conflict")
  try {
    return parse(result.stdout, result)
  } catch {
    // Low-level parser messages and SyntaxError causes can contain untrusted names/JSON.
    auditFailure(log, diagnostic, "invalid-evidence")
  }
}

function isExactPropagationError(error, entry) {
  if (error.code === "ETARGET") {
    return error.summary === `No matching version found for ${entry.name}@${entry.version}.`
  }
  if (error.code === "E404") {
    const escapedName = entry.name.replaceAll("/", "%2f")
    return (
      error.summary ===
      `Not Found - GET https://registry.npmjs.org/-/npm/v1/attestations/${escapedName}@${entry.version} - Not found`
    )
  }
  return false
}

function auditDiagnostic(result) {
  const byteCount = (value) =>
    typeof value === "string"
      ? Math.min(Buffer.byteLength(value, "utf8"), NPM_AUDIT_OUTPUT_MAX_BYTES + 1)
      : 0
  return {
    event: "npm-audit-diagnostic",
    ...(Number.isInteger(result?.exitCode) && result.exitCode >= 0 && result.exitCode <= 255
      ? { exitCode: result.exitCode }
      : {}),
    stdoutBytes: byteCount(result?.stdout),
    stderrBytes: byteCount(result?.stderr),
    rootShape: "unclassified",
  }
}

class TransientBatchFailure extends Error {}

// Only immutable publication observations opt in. Each call builds a new consumer
// and uses the same bounded runner. No partial output survives a failed attempt.
export async function verifyPublishedPackageBatch(verifier, input) {
  const request = deepFreeze(snapshotJson(input))
  try {
    return await verifier.verifyPackages(request)
  } catch (error) {
    if (!(error instanceof TransientBatchFailure)) throw error
    await new Promise((resolve) => setTimeout(resolve, 1000))
    return verifier.verifyPackages(request)
  }
}

function auditFailure(log, diagnostic, classification) {
  const safe = Object.freeze({ ...diagnostic, classification })
  log(safe)
  // Recovery/batch callers have no logger; existing CLI errors still retain this safe metadata.
  const message = `npm audit signatures failed: ${JSON.stringify(safe)}`
  if (classification === "batch-transient") throw new TransientBatchFailure(message)
  throw new Error(message)
}

function validateBatchContext(input) {
  // Check the declared array bound without executing an accessor, then snapshot
  // every identity before touching disk or yielding to mutable caller state.
  const entries = input != null && Object.getOwnPropertyDescriptor(input, "entries")?.value
  if (!Array.isArray(entries) || entries.length < 1 || entries.length > 64) {
    throw new TypeError("npm audit batch requires 1 through 64 exact packages")
  }
  const value = snapshotJson(input)
  assertExactFields(value, ["entries", "candidate"], "npm audit batch context")
  assertExactFields(
    value.candidate,
    ["version", "commitSha", "ciWorkflow", "ciCheck", "publisherWorkflow"],
    "npm audit batch candidate",
  )
  if (value.candidate.ciWorkflow !== "CI" || value.candidate.ciCheck !== "validate") {
    throw new TypeError("npm audit batch candidate CI identity is invalid")
  }
  const names = new Set()
  const identities = value.entries.map((entry) => {
    assertExactFields(
      entry,
      ["name", "version", "filename", "size", "sha256", "sha512", "npmIntegrity", "access"],
      "npm audit batch manifest entry",
    )
    const identity = validateAuditContext(entry, value.candidate)
    if (
      typeof entry.name !== "string" ||
      entry.name.length > 214 ||
      ["node_modules", "favicon.ico"].includes(entry.name) ||
      names.has(entry.name)
    ) {
      throw new TypeError("npm audit batch package identity is invalid or duplicate")
    }
    const tarballName = entry.name.startsWith("@")
      ? entry.name.slice(1).replaceAll("/", "-")
      : entry.name
    if (
      entry.filename !== `${tarballName}-${entry.version}.tgz` ||
      entry.access !== "public" ||
      !Number.isSafeInteger(entry.size) ||
      entry.size <= 0 ||
      typeof entry.sha256 !== "string" ||
      !/^[0-9a-f]{64}$/u.test(entry.sha256)
    ) {
      throw new TypeError("npm audit batch manifest entry is invalid")
    }
    names.add(entry.name)
    return identity
  })
  assertPreparedTarballPayload(value.entries)
  return identities
}

function parseBatchAudit(output, identities) {
  if (
    typeof output !== "string" ||
    Buffer.byteLength(output, "utf8") < 1 ||
    Buffer.byteLength(output, "utf8") > NPM_AUDIT_OUTPUT_MAX_BYTES
  ) {
    throw new Error("npm audit signatures output is missing or exceeds its byte limit")
  }
  let audit
  try {
    audit = snapshotJson(JSON.parse(output))
  } catch (error) {
    throw new Error("npm audit signatures output is malformed", { cause: error })
  }
  assertExactFields(audit, AUDIT_ROOT_FIELDS, "npm audit signatures output")
  if (
    !Array.isArray(audit.invalid) ||
    audit.invalid.length !== 0 ||
    !Array.isArray(audit.missing) ||
    audit.missing.length !== 0 ||
    !Array.isArray(audit.verified) ||
    audit.verified.length !== identities.length
  ) {
    throw new Error("npm audit batch has missing, invalid, or extra evidence")
  }
  const expected = new Map(identities.map(({ entry }) => [entry.name, entry.version]))
  for (const row of audit.verified) {
    assertExactFields(row, VERIFIED_FIELDS, "npm audit signatures verified entry")
    if (
      !expected.has(row.name) ||
      row.version !== expected.get(row.name) ||
      row.location !== `node_modules/${row.name}`
    ) {
      throw new Error("npm audit batch has foreign, duplicate, or conflicting evidence")
    }
    expected.delete(row.name)
  }
  // The original complete stdout is the proof. Never manufacture filtered output.
  return deepFreeze(
    identities.map((identity) => ({
      name: identity.entry.name,
      version: identity.entry.version,
      ...parseNpmAuditSignatures(output, identity),
    })),
  )
}

function validateAuditContext(entry, candidate) {
  const value = snapshotJson({ entry, candidate })
  if (
    value.entry === null ||
    Array.isArray(value.entry) ||
    typeof value.entry !== "object" ||
    !PACKAGE_NAME_PATTERN.test(value.entry.name) ||
    !isReleaseVersion(value.entry.version) ||
    !SHA512_PATTERN.test(value.entry.sha512) ||
    value.entry.npmIntegrity !== sha512Integrity(value.entry.sha512) ||
    value.candidate === null ||
    Array.isArray(value.candidate) ||
    typeof value.candidate !== "object" ||
    value.candidate.version !== value.entry.version ||
    !SHA_PATTERN.test(value.candidate.commitSha) ||
    value.candidate.publisherWorkflow !== ".github/workflows/release.yml"
  ) {
    throw new TypeError("npm audit verification context is invalid")
  }
  return value
}

function validateAttestationDescriptor(value, identity) {
  assertExactFields(value, ["url", "provenance"], "npm audit attestation descriptor")
  assertExactFields(value.provenance, ["predicateType"], "npm audit provenance descriptor")
  if (
    value.provenance.predicateType !== PROVENANCE_PREDICATE_TYPE ||
    !isExactAttestationUrl(value.url, identity.entry.name, identity.entry.version)
  ) {
    throw new Error("npm audit signatures lacks exact verified provenance")
  }
}

function verifiedProvenanceStatement(bundles, identity, { historical = false } = {}) {
  if (!Array.isArray(bundles) || bundles.length !== (historical ? 1 : 2)) {
    throw new Error("npm audit attestation bundle set is missing or ambiguous")
  }
  const publish = []
  const provenance = []
  for (const wrapper of bundles) {
    assertExactFields(
      wrapper,
      ["predicateType", "bundle", "signedAccessSignatureUrl"],
      "npm audit attestation bundle",
    )
    if (
      typeof wrapper.predicateType !== "string" ||
      typeof wrapper.signedAccessSignatureUrl !== "string" ||
      wrapper.bundle === null ||
      Array.isArray(wrapper.bundle) ||
      typeof wrapper.bundle !== "object"
    ) {
      throw new Error("npm audit attestation bundle is malformed")
    }
    if (wrapper.predicateType === PUBLISH_PREDICATE_TYPE) {
      publish.push(validateVerifiedPublishBundle(wrapper.bundle))
      continue
    }
    if (wrapper.predicateType === PROVENANCE_PREDICATE_TYPE) {
      provenance.push(decodeVerifiedStatement(wrapper.bundle, identity))
      continue
    }
    throw new Error("npm audit attestation bundle predicate is not permitted")
  }
  if (publish.length !== (historical ? 0 : 1)) {
    throw new Error("npm audit keyed publish attestation is missing, duplicate, or ambiguous")
  }
  if (provenance.length !== 1) {
    throw new Error("npm audit provenance bundle is missing, duplicate, or ambiguous")
  }
  return provenance[0]
}

function validateVerifiedPublishBundle(bundle) {
  validateSigstoreBundle(bundle, "npm audit publish Sigstore bundle")
  if (bundle.mediaType !== "application/vnd.dev.sigstore.bundle+json;version=0.2") {
    throw new Error("npm audit keyed publish attestation media type is invalid")
  }
  const signatures = bundle.dsseEnvelope.signatures
  if (signatures.length !== 1) {
    throw new Error("npm audit keyed publish attestation signature is ambiguous")
  }
  validateVerificationMaterial(bundle.verificationMaterial, "publicKey", "npm audit keyed publish")
  assertExactFields(
    bundle.verificationMaterial.publicKey,
    ["hint"],
    "npm audit keyed publish public key",
  )
  const signature = signatures[0]
  assertExactFields(signature, ["sig", "keyid"], "npm audit keyed publish signature")
  if (
    typeof signature.sig !== "string" ||
    signature.sig.length < 1 ||
    typeof signature.keyid !== "string" ||
    !/^SHA256:[A-Za-z0-9+/_=-]{1,256}$/u.test(signature.keyid) ||
    bundle.verificationMaterial.publicKey.hint !== signature.keyid
  ) {
    throw new Error("npm audit keyed publish attestation signature is invalid")
  }
}

function decodeVerifiedStatement(bundle, identity) {
  validateSigstoreBundle(bundle, "npm audit provenance Sigstore bundle")
  if (bundle.mediaType !== "application/vnd.dev.sigstore.bundle.v0.3+json") {
    throw new Error("npm audit provenance Sigstore bundle media type is invalid")
  }
  validateVerifiedCertificateIdentity(bundle.verificationMaterial, identity)
  const bytes = Buffer.from(bundle.dsseEnvelope.payload, "base64")
  if (bytes.length < 1 || bytes.toString("base64") !== bundle.dsseEnvelope.payload) {
    throw new Error("npm audit DSSE payload is malformed")
  }
  try {
    return snapshotJson(JSON.parse(UTF8_DECODER.decode(bytes)))
  } catch (error) {
    throw new Error("npm audit DSSE statement is malformed", { cause: error })
  }
}

function validateSigstoreBundle(bundle, label) {
  assertExactFields(bundle, ["mediaType", "verificationMaterial", "dsseEnvelope"], label)
  if (
    typeof bundle.mediaType !== "string" ||
    bundle.verificationMaterial === null ||
    Array.isArray(bundle.verificationMaterial) ||
    typeof bundle.verificationMaterial !== "object"
  ) {
    throw new Error("npm audit Sigstore bundle is malformed")
  }
  assertExactFields(
    bundle.dsseEnvelope,
    ["payload", "payloadType", "signatures"],
    "npm audit DSSE envelope",
  )
  if (
    bundle.dsseEnvelope.payloadType !== DSSE_PAYLOAD_TYPE ||
    typeof bundle.dsseEnvelope.payload !== "string" ||
    !Array.isArray(bundle.dsseEnvelope.signatures) ||
    bundle.dsseEnvelope.signatures.length < 1
  ) {
    throw new Error("npm audit DSSE envelope is malformed")
  }
}

function validateVerifiedCertificateIdentity(verificationMaterial, identity) {
  validateVerificationMaterial(verificationMaterial, "certificate", "npm audit provenance")
  const certificate = verificationMaterial.certificate
  assertExactFields(certificate, ["rawBytes"], "npm audit provenance certificate")
  if (typeof certificate.rawBytes !== "string" || certificate.rawBytes.length > 64 * 1024) {
    throw new Error("npm audit provenance certificate is malformed")
  }
  const bytes = Buffer.from(certificate.rawBytes, "base64")
  if (bytes.length < 1 || bytes.toString("base64") !== certificate.rawBytes) {
    throw new Error("npm audit provenance certificate is malformed")
  }
  let parsed
  try {
    parsed = new X509Certificate(bytes)
  } catch (error) {
    throw new Error("npm audit provenance certificate is malformed", { cause: error })
  }
  const expected = `URI:${EXPECTED_REPOSITORY}/${identity.candidate.publisherWorkflow}@refs/tags/v${identity.candidate.version}`
  if (parsed.subjectAltName !== expected) {
    throw new Error("npm audit provenance certificate identity does not match the release")
  }
}

function validateVerificationMaterial(verificationMaterial, keyField, label) {
  assertExactFields(
    verificationMaterial,
    [keyField, "tlogEntries", "timestampVerificationData"],
    `${label} verification material`,
  )
  assertExactFields(
    verificationMaterial.timestampVerificationData,
    ["rfc3161Timestamps"],
    `${label} timestamp verification data`,
  )
  if (
    !Array.isArray(verificationMaterial.tlogEntries) ||
    verificationMaterial.tlogEntries.length < 1 ||
    !Array.isArray(verificationMaterial.timestampVerificationData.rfc3161Timestamps)
  ) {
    throw new Error(`${label} verification material is malformed`)
  }
}

function validateProvenanceStatement(statement, identity) {
  assertExactFields(
    statement,
    ["_type", "subject", "predicateType", "predicate"],
    "npm audit provenance statement",
  )
  if (
    statement._type !== STATEMENT_TYPE ||
    statement.predicateType !== PROVENANCE_PREDICATE_TYPE ||
    !Array.isArray(statement.subject) ||
    statement.subject.length !== 1
  ) {
    throw new Error("npm audit provenance predicate or subject is invalid")
  }
  const subject = statement.subject[0]
  assertExactFields(subject, ["name", "digest"], "npm audit provenance subject")
  assertExactFields(subject.digest, ["sha512"], "npm audit provenance subject digest")
  if (
    subject.name !== npmSubjectName(identity.entry.name, identity.entry.version) ||
    subject.digest.sha512 !== identity.entry.sha512
  ) {
    throw new Error("npm audit provenance subject or integrity does not match the package")
  }
  assertExactFields(
    statement.predicate,
    ["buildDefinition", "runDetails"],
    "npm audit provenance predicate",
  )
  const build = statement.predicate.buildDefinition
  assertExactFields(
    build,
    ["buildType", "externalParameters", "internalParameters", "resolvedDependencies"],
    "npm audit provenance build definition",
  )
  if (build.buildType !== PROVENANCE_BUILD_TYPE) {
    throw new Error("npm audit provenance build type is invalid")
  }
  assertExactFields(build.externalParameters, ["workflow"], "npm audit external parameters")
  const workflow = build.externalParameters.workflow
  assertExactFields(workflow, ["ref", "repository", "path"], "npm audit provenance workflow")
  const expectedRef = `refs/tags/v${identity.candidate.version}`
  if (workflow.repository !== EXPECTED_REPOSITORY) {
    throw new Error("npm audit provenance repository does not match the release")
  }
  if (workflow.path !== identity.candidate.publisherWorkflow) {
    throw new Error("npm audit provenance workflow does not match the release")
  }
  if (workflow.ref !== expectedRef) {
    throw new Error("npm audit provenance ref does not match the exact release tag")
  }
  if (!Array.isArray(build.resolvedDependencies) || build.resolvedDependencies.length !== 1) {
    throw new Error("npm audit provenance resolved dependency is ambiguous")
  }
  const dependency = build.resolvedDependencies[0]
  assertExactFields(dependency, ["uri", "digest"], "npm audit provenance dependency")
  assertExactFields(dependency.digest, ["gitCommit"], "npm audit provenance commit")
  if (
    dependency.uri !== `git+${EXPECTED_REPOSITORY}@${expectedRef}` ||
    dependency.digest.gitCommit !== identity.candidate.commitSha
  ) {
    throw new Error("npm audit provenance commit does not match the release")
  }
  assertExactFields(
    statement.predicate.runDetails,
    ["builder", "metadata"],
    "npm audit provenance run details",
  )
  assertExactFields(statement.predicate.runDetails.builder, ["id"], "npm audit provenance builder")
  if (statement.predicate.runDetails.builder.id !== GITHUB_HOSTED_BUILDER) {
    throw new Error("npm audit provenance builder is invalid")
  }
  return {
    predicateType: PROVENANCE_PREDICATE_TYPE,
    workflow: workflow.path,
    commitSha: dependency.digest.gitCommit,
    repository: workflow.repository,
    ref: workflow.ref,
  }
}

function validatePublisherProvenanceEnvironment(source, candidate) {
  let identity
  try {
    identity = snapshotJson(candidate)
  } catch {
    throw new TypeError("npm publish provenance environment is invalid")
  }
  if (
    identity === null ||
    Array.isArray(identity) ||
    typeof identity !== "object" ||
    !isReleaseVersion(identity.version) ||
    !SHA_PATTERN.test(identity.commitSha) ||
    identity.publisherWorkflow !== ".github/workflows/release.yml"
  ) {
    throw new TypeError("npm publish provenance environment is invalid")
  }
  const ref = `refs/tags/v${identity.version}`
  const expected = {
    GITHUB_ACTIONS: "true",
    GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_REF: ref,
    GITHUB_REPOSITORY: "cacheplane/b4run",
    GITHUB_SERVER_URL: "https://github.com",
    GITHUB_SHA: identity.commitSha,
    GITHUB_WORKFLOW_REF: `cacheplane/b4run/${identity.publisherWorkflow}@${ref}`,
    RUNNER_ENVIRONMENT: "github-hosted",
  }
  for (const [name, value] of Object.entries(expected)) {
    if (source[name] !== value) {
      throw new Error("npm publish provenance environment does not match the release candidate")
    }
  }
  for (const name of [
    "GITHUB_REPOSITORY_ID",
    "GITHUB_REPOSITORY_OWNER_ID",
    "GITHUB_RUN_ATTEMPT",
    "GITHUB_RUN_ID",
  ]) {
    if (typeof source[name] !== "string" || !POSITIVE_DECIMAL_PATTERN.test(source[name])) {
      throw new Error("npm publish provenance environment does not match the release candidate")
    }
  }
  return Object.fromEntries(
    [
      ...Object.keys(expected),
      "GITHUB_REPOSITORY_ID",
      "GITHUB_REPOSITORY_OWNER_ID",
      "GITHUB_RUN_ATTEMPT",
      "GITHUB_RUN_ID",
    ].map((name) => [name, source[name]]),
  )
}

function npmEnvironment(source, { home, cache, preserveOidc, additionalEnvironment = {} }) {
  const inheritedNames = [
    "CI",
    "COLORTERM",
    "COMSPEC",
    "FORCE_COLOR",
    "GITHUB_ACTIONS",
    "LANG",
    "LC_ALL",
    "PATH",
    "Path",
    "PATHEXT",
    "SYSTEMROOT",
    "TEMP",
    "TERM",
    "TMP",
    "TMPDIR",
  ]
  if (preserveOidc) {
    inheritedNames.push("ACTIONS_ID_TOKEN_REQUEST_TOKEN", "ACTIONS_ID_TOKEN_REQUEST_URL")
  }
  const environment = Object.fromEntries(
    inheritedNames.flatMap((name) =>
      typeof source[name] === "string" ? [[name, source[name]]] : [],
    ),
  )
  return {
    ...environment,
    ...additionalEnvironment,
    HOME: home,
    USERPROFILE: home,
    npm_config_audit: "false",
    npm_config_cache: cache,
    npm_config_fund: "false",
    npm_config_globalconfig: path.join(home, "global.npmrc"),
    npm_config_ignore_scripts: "true",
    npm_config_package_lock: "false",
    npm_config_registry: `${PUBLIC_REGISTRY_ORIGIN}/`,
    npm_config_update_notifier: "false",
    npm_config_userconfig: path.join(home, ".npmrc"),
  }
}

async function assertSyntheticAuditTree(fileSystem, consumer, packageName) {
  const [rootPackageJson, targetPackageJson, rootEntries, packageEntries] = await Promise.all([
    fileSystem.readFile(consumer.rootPackageJsonPath),
    fileSystem.readFile(consumer.targetPackageJsonPath),
    fileSystem.readdir(consumer.directory),
    fileSystem.readdir(consumer.packageDirectory),
  ])
  if (
    !Buffer.from(rootPackageJson).equals(consumer.rootPackageJson) ||
    !Buffer.from(targetPackageJson).equals(consumer.targetPackageJson) ||
    !arraysEqual(rootEntries.sort(), ["node_modules", "package.json"]) ||
    !arraysEqual(packageEntries.sort(), ["package.json"])
  ) {
    throw new Error(`npm audit consumer identity changed for ${packageName}`)
  }
  const segments = packageName.split("/")
  const nodeModulesEntries = (
    await fileSystem.readdir(path.join(consumer.directory, "node_modules"))
  ).sort()
  if (!arraysEqual(nodeModulesEntries, [segments[0]])) {
    throw new Error(`npm audit consumer identity changed for ${packageName}`)
  }
  if (segments.length === 2) {
    const scopeEntries = (
      await fileSystem.readdir(path.join(consumer.directory, "node_modules", segments[0]))
    ).sort()
    if (!arraysEqual(scopeEntries, [segments[1]])) {
      throw new Error(`npm audit consumer identity changed for ${packageName}`)
    }
  }
}

async function writeEmptyNpmConfigs(fileSystem, home, { userconfig = "" } = {}) {
  await Promise.all([
    fileSystem.writeFile(path.join(home, ".npmrc"), userconfig, { flag: "wx", mode: 0o600 }),
    fileSystem.writeFile(path.join(home, "global.npmrc"), "", { flag: "wx", mode: 0o600 }),
  ])
}

function validateBootstrapOption(bootstrap) {
  if (bootstrap === undefined) return null
  if (
    bootstrap === null ||
    Array.isArray(bootstrap) ||
    typeof bootstrap !== "object" ||
    Object.keys(bootstrap).length !== 1 ||
    !Object.hasOwn(bootstrap, "token")
  ) {
    throw new TypeError("npm audit verifier bootstrap option must be exactly { token }")
  }
  return validateBootstrapToken(bootstrap.token)
}

function assertNpm11Version(output) {
  if (output !== EXPECTED_NPM_VERSION && output !== `${EXPECTED_NPM_VERSION}\n`) {
    throw new Error(`The release publisher requires exact stable npm ${EXPECTED_NPM_VERSION}`)
  }
}

function assertPublicRegistry(value) {
  if (value !== PUBLIC_REGISTRY_ORIGIN && value !== `${PUBLIC_REGISTRY_ORIGIN}/`) {
    throw new Error("npm audit signatures did not use the exact public registry")
  }
}

function isExactAttestationUrl(value, name, version) {
  if (typeof value !== "string") return false
  let url
  try {
    url = new URL(value)
  } catch {
    return false
  }
  if (
    url.origin !== PUBLIC_REGISTRY_ORIGIN ||
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    return false
  }
  try {
    return decodeURIComponent(url.pathname) === `/-/npm/v1/attestations/${name}@${version}`
  } catch {
    return false
  }
}

function npmSubjectName(name, version) {
  if (!name.startsWith("@")) return `pkg:npm/${name}@${version}`
  const [scope, packageName] = name.split("/")
  return `pkg:npm/${encodeURIComponent(scope)}/${packageName}@${version}`
}

function sha512Integrity(sha512) {
  return `sha512-${Buffer.from(sha512, "hex").toString("base64")}`
}

function auditNames(entries) {
  return entries
    .map((entry) => `${entry?.name ?? "<unknown>"}@${entry?.version ?? "<unknown>"}`)
    .join(", ")
}

function isReleaseVersion(value) {
  return isExactSemver(value) && parseSemver(value).build.length === 0
}

function assertExactFields(value, fields, label) {
  if (value === null || Array.isArray(value) || typeof value !== "object") {
    throw new Error(`${label} is malformed`)
  }
  const keys = Object.keys(value)
  if (keys.length !== fields.length || fields.some((field) => !Object.hasOwn(value, field))) {
    throw new Error(`${label} contains missing or unknown fields`)
  }
}

function isAbortSignal(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    typeof value.aborted === "boolean" &&
    typeof value.addEventListener === "function" &&
    typeof value.removeEventListener === "function"
  )
}

function deepFreeze(value) {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child)
    Object.freeze(value)
  }
  return value
}

function arraysEqual(left, right) {
  return left.length === right.length && left.every((value, index) => value === right[index])
}
