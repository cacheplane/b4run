import assert from "node:assert/strict"
import { execFileSync, spawn } from "node:child_process"
import { createHash } from "node:crypto"
import * as fs from "node:fs/promises"
import { access, readdir, readFile, stat, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import test from "node:test"

import {
  createNpmAuditVerifier,
  NPM_AUDIT_OUTPUT_MAX_BYTES,
  NPM_AUDIT_VERIFIER,
  parseHistoricalNpmAuditResult,
  parseIncidentNpmAuditResult,
  parseNpmAuditSignatures,
  verifyPublishedPackageBatch,
} from "../npm-audit.mjs"
import { createStrictSmokeProcessRunner } from "../smoke-process-runner.mjs"
import {
  EXACT_NPM_PROVENANCE_CERTIFICATE,
  MULTIPLE_NPM_PROVENANCE_CERTIFICATE,
  WRONG_NPM_PROVENANCE_CERTIFICATE,
} from "./fixtures/b4-npm-audit-certificates.mjs"
import {
  TEST_CANDIDATE,
  TEST_MANIFEST,
  TEST_OFFICIAL_AUDIT,
  testRecord,
} from "./fixtures/historical-0155.mjs"

const HOSTILE_CACHE_ENVIRONMENT = Object.freeze({
  npm_config_offline: "true",
  NPM_CONFIG_OFFLINE: "true",
  npm_config_prefer_offline: "true",
  NPM_CONFIG_PREFER_OFFLINE: "true",
  npm_config_prefer_online: "false",
  NPM_CONFIG_PREFER_ONLINE: "false",
})

const VERSION = "0.8.22"
const COMMIT_SHA = "0123456789abcdef0123456789abcdef01234567"
const ENTRY = Object.freeze(packageEntry("@b4run/sdk"))
const CANDIDATE = Object.freeze({
  version: VERSION,
  commitSha: COMMIT_SHA,
  publisherWorkflow: ".github/workflows/release.yml",
})

test("strict smoke commands preserve the result needed by the real npm audit verifier", async (t) => {
  for (const scenario of [
    { name: "successful signed evidence", exitCode: 0, stdout: auditOutput(), status: "verified" },
    {
      name: "accepted transient error",
      exitCode: 1,
      stdout: errorOutput("E503"),
      status: "pending",
    },
    {
      name: "nonzero exit with success-shaped evidence",
      exitCode: 1,
      stdout: auditOutput(),
      error: /exit-output-conflict/u,
    },
    {
      name: "unaccepted command failure",
      exitCode: 2,
      stdout: auditOutput(),
      error: /command-failure/u,
    },
  ]) {
    await t.test(scenario.name, async () => {
      const runner = createStrictSmokeProcessRunner({
        containment: {
          async probe() {
            return { adapter: "systemd-cgroup-v2", imageOS: "ubuntu24", imageVersion: "test" }
          },
          async runContained({ command, args, acceptedExitCodes }) {
            assert.equal(command, "npm")
            if (args[0] === "--version") {
              return { stdout: "11.17.0\n", stderr: "", exitCode: 0 }
            }
            assert.equal(args[0], "audit")
            assert.deepEqual(acceptedExitCodes, [0, 1])
            return { stdout: scenario.stdout, stderr: "", exitCode: scenario.exitCode }
          },
        },
      })
      await runner.probe()
      const verifier = await createNpmAuditVerifier({
        runNpm: runner.runCommand,
        environment: { PATH: process.env.PATH ?? "" },
        signal: new AbortController().signal,
      })
      try {
        const verify = () => verifier.verifyPackage({ entry: ENTRY, candidate: CANDIDATE })
        if (scenario.error) await assert.rejects(verify(), scenario.error)
        else assert.equal((await verify()).status, scenario.status)
      } finally {
        await verifier.dispose()
      }
    })
  }
})

test("parses the exact npm 11 audit shape and binds its verified SLSA statement", () => {
  assert.equal(NPM_AUDIT_VERIFIER, "npm-audit-signatures@11.17.0")
  const expected = {
    status: "verified",
    signature: { status: "valid", verifier: NPM_AUDIT_VERIFIER },
    provenance: {
      predicateType: "https://slsa.dev/provenance/v1",
      workflow: CANDIDATE.publisherWorkflow,
      commitSha: COMMIT_SHA,
      repository: "https://github.com/cacheplane/b4run",
      ref: `refs/tags/v${VERSION}`,
    },
  }

  assert.deepEqual(
    parseNpmAuditSignatures(auditOutput(), { entry: ENTRY, candidate: CANDIDATE }),
    expected,
  )
  assert.deepEqual(
    parseNpmAuditSignatures(auditOutput({ registry: "https://registry.npmjs.org" }), {
      entry: ENTRY,
      candidate: CANDIDATE,
    }),
    expected,
  )
})

test("rejects unsigned, forged, or ambiguous provenance even when registry JSON claims it", () => {
  const rows = [
    [{ verified: [] }, null],
    [
      { attestations: { url: attestationUrl(), publish: { predicateType: "publish" } } },
      /attestation|provenance/iu,
    ],
    [{ repository: "https://github.com/fork/b4-run" }, /repository/iu],
    [{ workflow: ".github/workflows/other.yml" }, /workflow/iu],
    [{ ref: "refs/heads/main" }, /ref/iu],
    [{ commitSha: "f".repeat(40) }, /commit/iu],
    [{ subjectName: "pkg:npm/%40b4run/sdk@0.8.21" }, /subject/iu],
    [{ subjectSha512: "f".repeat(128) }, /subject|integrity/iu],
    [{ predicateType: "https://example.test/unsigned" }, /provenance|predicate/iu],
    [{ duplicateProvenance: true }, /duplicate|ambiguous|provenance/iu],
    [{ provenanceOnly: true }, /publish|signature|attestation/iu],
    [{ publishKeyid: "" }, /publish|key|signature/iu],
    [{ publishHint: "" }, /publish|key|signature/iu],
    [{ duplicatePublish: true }, /duplicate|ambiguous|publish/iu],
    [{ certificateRawBytes: WRONG_NPM_PROVENANCE_CERTIFICATE }, /certificate|identity|workflow/iu],
    [
      { certificateRawBytes: MULTIPLE_NPM_PROVENANCE_CERTIFICATE },
      /certificate|identity|multiple/iu,
    ],
  ]

  for (const [drift, expected] of rows) {
    const result = () =>
      parseNpmAuditSignatures(auditOutput(drift), { entry: ENTRY, candidate: CANDIDATE })
    if (expected === null) assert.deepEqual(result(), { status: "pending" })
    else assert.throws(result, expected)
  }
})

test("fails closed on strict audit-output drift, conflicting versions, and output limits", () => {
  for (const raw of [
    "{}",
    JSON.stringify({ invalid: [], missing: [], verified: [], summary: {} }),
    JSON.stringify({ invalid: "none", missing: [], verified: [] }),
    `${" ".repeat(2 * 1024 * 1024)}{}`,
  ]) {
    assert.throws(
      () => parseNpmAuditSignatures(raw, { entry: ENTRY, candidate: CANDIDATE }),
      /audit|output|malformed|limit/iu,
    )
  }

  assert.throws(
    () =>
      parseNpmAuditSignatures(auditOutput({ version: "0.8.21" }), {
        entry: ENTRY,
        candidate: CANDIDATE,
      }),
    /version|exact/iu,
  )
  assert.throws(
    () =>
      parseNpmAuditSignatures(auditOutput({ registry: "https://registry.example.test/" }), {
        entry: ENTRY,
        candidate: CANDIDATE,
      }),
    /registry/iu,
  )
})

test("uses one synthetic exact-package tree with no install, unpack, or lockfile", async () => {
  const calls = []
  const sourceEnvironment = {
    ...HOSTILE_CACHE_ENVIRONMENT,
    PATH: process.env.PATH ?? "",
    LANG: "en_US.UTF-8",
    GITHUB_ACTIONS: "true",
    GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_REF: `refs/tags/v${VERSION}`,
    GITHUB_REPOSITORY: "cacheplane/b4run",
    GITHUB_REPOSITORY_ID: "123456789",
    GITHUB_REPOSITORY_OWNER_ID: "987654321",
    GITHUB_RUN_ATTEMPT: "1",
    GITHUB_RUN_ID: "100",
    GITHUB_SERVER_URL: "https://github.com",
    GITHUB_SHA: COMMIT_SHA,
    GITHUB_WORKFLOW_REF: `cacheplane/b4run/.github/workflows/release.yml@refs/tags/v${VERSION}`,
    RUNNER_ENVIRONMENT: "github-hosted",
    NODE_OPTIONS: "--require=/credential/stealer.cjs",
    NPM_TOKEN: "must-not-leak",
    NODE_AUTH_TOKEN: "must-not-leak",
    GITHUB_TOKEN: "must-not-leak",
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: "exact-oidc-token",
    ACTIONS_ID_TOKEN_REQUEST_URL: "https://token.actions.githubusercontent.com/exact",
  }
  const originalEnvironment = { ...sourceEnvironment }
  const verifier = await createNpmAuditVerifier({
    environment: sourceEnvironment,
    signal: new AbortController().signal,
    async runNpm(command, args, options) {
      calls.push({ command, args, options })
      if (args[0] === "--version") return { stdout: "11.17.0\n", stderr: "", exitCode: 0 }
      if (args[0] === "audit") {
        assert.deepEqual((await readdir(options.cwd)).sort(), ["node_modules", "package.json"])
        assert.deepEqual(await readdir(path.join(options.cwd, "node_modules")), ["@b4run"])
        assert.deepEqual(await readdir(path.join(options.cwd, "node_modules", "@b4run")), ["sdk"])
        assert.deepEqual(
          JSON.parse(await readFile(path.join(options.cwd, "package.json"), "utf8")),
          {
            name: "b4-release-audit-consumer",
            version: "0.0.0",
            private: true,
            dependencies: { [ENTRY.name]: ENTRY.version },
          },
        )
        assert.deepEqual(
          JSON.parse(
            await readFile(
              path.join(options.cwd, "node_modules", ...ENTRY.name.split("/"), "package.json"),
              "utf8",
            ),
          ),
          { name: ENTRY.name, version: ENTRY.version },
        )
        assert.deepEqual(
          await readdir(path.join(options.cwd, "node_modules", ...ENTRY.name.split("/"))),
          ["package.json"],
        )
        await assert.rejects(access(path.join(options.cwd, "package-lock.json")))
        return { stdout: auditOutput(), stderr: "", exitCode: 0 }
      }
      throw new Error(`unexpected npm operation ${args[0]}`)
    },
  })
  const root = verifier.root
  try {
    assert.equal(
      (await verifier.verifyPackage({ entry: ENTRY, candidate: CANDIDATE })).status,
      "verified",
    )
    assert.equal(
      (await verifier.verifyPackage({ entry: ENTRY, candidate: CANDIDATE })).status,
      "verified",
    )

    assert.deepEqual(
      calls.map(({ command, args }) => [command, ...args]),
      [
        ["npm", "--version"],
        ["npm", "audit", "signatures", "--no-package-lock", "--json", "--include-attestations"],
        ["npm", "audit", "signatures", "--no-package-lock", "--json", "--include-attestations"],
      ],
    )
    const audits = calls.slice(1)
    assert.ok(audits[0].options.cwd.startsWith(root))
    assert.ok(audits.every(({ options }) => options.cwd === audits[0].options.cwd))
    assert.ok(audits.every(({ options }) => options.acceptedExitCodes.join(",") === "0,1"))
    for (const { options } of audits) {
      assert.ok(options.signal instanceof AbortSignal)
      assert.ok(options.env.HOME.startsWith(root))
      assert.equal(options.env.npm_config_registry, "https://registry.npmjs.org/")
      assert.equal(options.env.npm_config_ignore_scripts, "true")
      assert.equal(options.env.npm_config_prefer_online, "true")
      for (const key of Object.keys(HOSTILE_CACHE_ENVIRONMENT)) {
        if (key !== "npm_config_prefer_online") assert.equal(options.env[key], undefined, key)
      }
      for (const secret of [
        "NODE_OPTIONS",
        "NPM_TOKEN",
        "NODE_AUTH_TOKEN",
        "GITHUB_TOKEN",
        "ACTIONS_ID_TOKEN_REQUEST_TOKEN",
        "ACTIONS_ID_TOKEN_REQUEST_URL",
      ]) {
        assert.equal(options.env[secret], undefined, secret)
      }
    }

    const publishEnvironment = verifier.publisherEnvironment({ candidate: CANDIDATE })
    for (const key of Object.keys(HOSTILE_CACHE_ENVIRONMENT)) {
      assert.equal(publishEnvironment[key], undefined, key)
    }
    assert.deepEqual(sourceEnvironment, originalEnvironment)
    assert.equal(publishEnvironment.ACTIONS_ID_TOKEN_REQUEST_TOKEN, "exact-oidc-token")
    assert.equal(
      publishEnvironment.ACTIONS_ID_TOKEN_REQUEST_URL,
      "https://token.actions.githubusercontent.com/exact",
    )
    assert.equal(publishEnvironment.GITHUB_TOKEN, undefined)
    assert.equal(publishEnvironment.NPM_TOKEN, undefined)
    assert.equal(publishEnvironment.NODE_OPTIONS, undefined)
    assert.ok(publishEnvironment.HOME.startsWith(root))
    for (const name of [
      "GITHUB_ACTIONS",
      "GITHUB_EVENT_NAME",
      "GITHUB_REF",
      "GITHUB_REPOSITORY",
      "GITHUB_REPOSITORY_ID",
      "GITHUB_REPOSITORY_OWNER_ID",
      "GITHUB_RUN_ATTEMPT",
      "GITHUB_RUN_ID",
      "GITHUB_SERVER_URL",
      "GITHUB_SHA",
      "GITHUB_WORKFLOW_REF",
      "RUNNER_ENVIRONMENT",
    ]) {
      assert.equal(publishEnvironment[name], sourceEnvironment[name], name)
    }

    for (const [name, invalid] of [
      ["GITHUB_REF", "refs/heads/main"],
      ["GITHUB_REPOSITORY", "fork/b4-run"],
      ["GITHUB_SHA", "f".repeat(40)],
      ["GITHUB_WORKFLOW_REF", "cacheplane/b4run/.github/workflows/other.yml@refs/tags/v0.8.22"],
      ["RUNNER_ENVIRONMENT", "self-hosted"],
    ]) {
      const valid = sourceEnvironment[name]
      sourceEnvironment[name] = invalid
      assert.throws(
        () => verifier.publisherEnvironment({ candidate: CANDIDATE }),
        /provenance environment/iu,
      )
      sourceEnvironment[name] = valid
    }
  } finally {
    await verifier.dispose()
  }
  await assert.rejects(access(root))
})

const BOOTSTRAP_TOKEN = "npm_bootstrapSECRETtoken0123456789"
// The publish npmrc carries a literal environment reference, never the value.
const NPMRC_TOKEN_REFERENCE = [
  "//registry.npmjs.org/:_authToken=$",
  "{B4_NPM_BOOTSTRAP_TOKEN}\n",
].join("")

test("OIDC verifier writes empty npm configs and forwards no registry credential despite ambient tokens", async () => {
  const verifier = await createNpmAuditVerifier({
    environment: {
      ...provenanceEnvironment(),
      NPM_TOKEN: "ambient-must-not-leak",
      NODE_AUTH_TOKEN: "ambient-must-not-leak",
      B4_NPM_BOOTSTRAP_TOKEN: BOOTSTRAP_TOKEN,
      B4_NPM_BOOTSTRAP_AUTHORIZATION: "{}",
      npm_config__authToken: "ambient-must-not-leak",
      NPM_CONFIG__AUTHTOKEN: "ambient-must-not-leak",
    },
    signal: new AbortController().signal,
    async runNpm(_command, args) {
      if (args[0] === "--version") return { stdout: "11.17.0\n", stderr: "", exitCode: 0 }
      throw new Error(`unexpected npm operation ${args[0]}`)
    },
  })
  try {
    for (const home of ["audit-home", "publish-home"]) {
      assert.equal(await readFile(path.join(verifier.root, home, ".npmrc"), "utf8"), "")
      assert.equal(await readFile(path.join(verifier.root, home, "global.npmrc"), "utf8"), "")
    }
    const publish = verifier.publisherEnvironment({ candidate: CANDIDATE })
    for (const name of Object.keys(publish)) {
      assert.doesNotMatch(name, /B4_NPM|NPM_TOKEN|NODE_AUTH_TOKEN|_authToken|AUTHTOKEN/iu, name)
      assert.doesNotMatch(String(publish[name]), /must-not-leak|npm_bootstrap/u, name)
    }
    assert.equal(publish.ACTIONS_ID_TOKEN_REQUEST_TOKEN, "exact-oidc-token")
  } finally {
    await verifier.dispose()
  }
})

test("explicit bootstrap configuration confines the token reference to the publish npmrc and the token to npm publish", async () => {
  const calls = []
  const verifier = await createNpmAuditVerifier({
    environment: { ...provenanceEnvironment(), B4_NPM_BOOTSTRAP_TOKEN: "ambient-ignored" },
    signal: new AbortController().signal,
    bootstrap: { token: BOOTSTRAP_TOKEN },
    async runNpm(command, args, options) {
      calls.push({ command, args, options })
      if (args[0] === "--version") return { stdout: "11.17.0\n", stderr: "", exitCode: 0 }
      if (args[0] === "audit") return { stdout: auditOutput(), stderr: "", exitCode: 0 }
      throw new Error(`unexpected npm operation ${args[0]}`)
    },
  })
  const root = verifier.root
  try {
    const publishNpmrc = path.join(root, "publish-home", ".npmrc")
    assert.equal(await readFile(publishNpmrc, "utf8"), NPMRC_TOKEN_REFERENCE)
    assert.equal((await stat(publishNpmrc)).mode & 0o777, 0o600)
    assert.equal((await stat(path.join(root, "publish-home"))).mode & 0o777, 0o700)
    assert.equal(await readFile(path.join(root, "publish-home", "global.npmrc"), "utf8"), "")
    assert.equal(await readFile(path.join(root, "audit-home", ".npmrc"), "utf8"), "")
    assert.equal(await readFile(path.join(root, "audit-home", "global.npmrc"), "utf8"), "")
    for (const file of await listFiles(root)) {
      assert.doesNotMatch(await readFile(file, "utf8"), /npm_bootstrapSECRET/u, file)
    }

    assert.equal(
      (await verifier.verifyPackage({ entry: ENTRY, candidate: CANDIDATE })).status,
      "verified",
    )
    assert.deepEqual(
      calls.map(({ args }) => args[0]),
      ["--version", "audit"],
    )
    for (const { options } of calls) {
      assert.equal(options.env.B4_NPM_BOOTSTRAP_TOKEN, undefined)
      assert.equal(options.env.npm_config_userconfig, path.join(root, "audit-home", ".npmrc"))
      assert.doesNotMatch(JSON.stringify(options.env), /npm_bootstrapSECRET|ambient-ignored/u)
    }

    const publish = verifier.publisherEnvironment({ candidate: CANDIDATE })
    assert.equal(publish.B4_NPM_BOOTSTRAP_TOKEN, BOOTSTRAP_TOKEN)
    assert.equal(publish.npm_config_userconfig, publishNpmrc)
    assert.equal(publish.npm_config_globalconfig, path.join(root, "publish-home", "global.npmrc"))
    assert.equal(publish.npm_config_registry, "https://registry.npmjs.org/")
    assert.equal(publish.ACTIONS_ID_TOKEN_REQUEST_TOKEN, "exact-oidc-token")
    assert.equal(
      publish.ACTIONS_ID_TOKEN_REQUEST_URL,
      "https://token.actions.githubusercontent.com/exact",
    )
    assert.equal(publish.NPM_TOKEN, undefined)
    assert.equal(publish.NODE_AUTH_TOKEN, undefined)
    assert.equal(publish.B4_NPM_BOOTSTRAP_AUTHORIZATION, undefined)
    assert.equal(
      Object.values(publish).filter((value) => String(value).includes(BOOTSTRAP_TOKEN)).length,
      1,
    )
  } finally {
    await verifier.dispose()
  }
  await assert.rejects(access(root))
})

test("bootstrap configuration rejects malformed options and credentials without echoing them and cleans up", async () => {
  const before = new Set(await readdir(os.tmpdir()))
  for (const bootstrap of [
    null,
    "token",
    {},
    { token: "" },
    { token: `${BOOTSTRAP_TOKEN}\n` },
    { token: `${BOOTSTRAP_TOKEN} ` },
    { token: `${BOOTSTRAP_TOKEN}\0` },
    { token: BOOTSTRAP_TOKEN, extra: true },
    { token: 42 },
  ]) {
    let caught = null
    try {
      await createNpmAuditVerifier({
        environment: provenanceEnvironment(),
        signal: new AbortController().signal,
        bootstrap,
        async runNpm() {
          throw new Error("npm must not run before the bootstrap option is validated")
        },
      })
    } catch (error) {
      caught = error
    }
    assert.ok(caught instanceof TypeError, JSON.stringify(bootstrap))
    assert.doesNotMatch(caught.message, /npm_bootstrapSECRET/u)
    assert.doesNotMatch(String(caught.stack), /npm_bootstrapSECRET/u)
  }
  const after = (await readdir(os.tmpdir())).filter(
    (entry) => entry.startsWith("b4-npm-audit-") && !before.has(entry),
  )
  assert.deepEqual(after, [])
})

function provenanceEnvironment() {
  return {
    PATH: process.env.PATH ?? "",
    GITHUB_ACTIONS: "true",
    GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_REF: `refs/tags/v${VERSION}`,
    GITHUB_REPOSITORY: "cacheplane/b4run",
    GITHUB_REPOSITORY_ID: "1210070282",
    GITHUB_REPOSITORY_OWNER_ID: "987654321",
    GITHUB_RUN_ATTEMPT: "1",
    GITHUB_RUN_ID: "100",
    GITHUB_SERVER_URL: "https://github.com",
    GITHUB_SHA: COMMIT_SHA,
    GITHUB_WORKFLOW_REF: `cacheplane/b4run/.github/workflows/release.yml@refs/tags/v${VERSION}`,
    RUNNER_ENVIRONMENT: "github-hosted",
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: "exact-oidc-token",
    ACTIONS_ID_TOKEN_REQUEST_URL: "https://token.actions.githubusercontent.com/exact",
  }
}

async function listFiles(root) {
  const entries = await readdir(root, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    const target = path.join(root, entry.name)
    if (entry.isDirectory()) files.push(...(await listFiles(target)))
    else files.push(target)
  }
  return files
}

test("rejects an audit command that creates a lockfile in the synthetic tree", async () => {
  const verifier = await createNpmAuditVerifier({
    environment: { PATH: process.env.PATH ?? "" },
    signal: new AbortController().signal,
    async runNpm(_command, args, options) {
      if (args[0] === "--version") return { stdout: "11.17.0\n", stderr: "", exitCode: 0 }
      if (args[0] === "audit") {
        await writeFile(path.join(options.cwd, "package-lock.json"), "{}\n")
        return { stdout: auditOutput(), stderr: "", exitCode: 0 }
      }
      throw new Error(`unexpected npm operation ${args[0]}`)
    },
  })
  try {
    await assert.rejects(
      verifier.verifyPackage({ entry: ENTRY, candidate: CANDIDATE }),
      /consumer identity/iu,
    )
  } finally {
    await verifier.dispose()
  }
})

test("pins the exact npm CLI contract consumed by the strict audit parser", async () => {
  for (const version of ["11.16.0", "11.17.1", "12.0.0"]) {
    await assert.rejects(async () => {
      const verifier = await createNpmAuditVerifier({
        environment: { PATH: process.env.PATH ?? "" },
        signal: new AbortController().signal,
        async runNpm(_command, args) {
          if (args[0] === "--version") {
            return { stdout: `${version}\n`, stderr: "", exitCode: 0 }
          }
          throw new Error("audit must not run")
        },
      })
      await verifier.dispose()
    }, /exact stable npm 11/iu)
  }
})

function auditOutput(drift = {}) {
  const version = drift.version ?? VERSION
  const repository = drift.repository ?? "https://github.com/cacheplane/b4run"
  const workflow = drift.workflow ?? CANDIDATE.publisherWorkflow
  const ref = drift.ref ?? `refs/tags/v${VERSION}`
  const commitSha = drift.commitSha ?? COMMIT_SHA
  const predicateType = drift.predicateType ?? "https://slsa.dev/provenance/v1"
  const statement = {
    _type: "https://in-toto.io/Statement/v1",
    subject: [
      {
        name: drift.subjectName ?? npmSubjectName(ENTRY.name, version),
        digest: { sha512: drift.subjectSha512 ?? ENTRY.sha512 },
      },
    ],
    predicateType,
    predicate: {
      buildDefinition: {
        buildType: "https://slsa-framework.github.io/github-actions-buildtypes/workflow/v1",
        externalParameters: { workflow: { ref, repository, path: workflow } },
        internalParameters: { github: { event_name: "push" } },
        resolvedDependencies: [
          {
            uri: `git+${repository}@${ref}`,
            digest: { gitCommit: commitSha },
          },
        ],
      },
      runDetails: {
        builder: { id: "https://github.com/actions/runner/github-hosted" },
        metadata: {
          invocationId: "https://github.com/cacheplane/b4run/actions/runs/100/attempts/1",
        },
      },
    },
  }
  const provenance = {
    predicateType,
    bundle: {
      mediaType: "application/vnd.dev.sigstore.bundle.v0.3+json",
      verificationMaterial: {
        certificate: {
          rawBytes: drift.certificateRawBytes ?? EXACT_NPM_PROVENANCE_CERTIFICATE,
        },
        tlogEntries: [{}],
        timestampVerificationData: { rfc3161Timestamps: [] },
      },
      dsseEnvelope: {
        payload: Buffer.from(JSON.stringify(statement), "utf8").toString("base64"),
        payloadType: "application/vnd.in-toto+json",
        signatures: [{ sig: "npm-verified", keyid: "" }],
      },
    },
    signedAccessSignatureUrl: "",
  }
  const verified = drift.verified ?? [
    {
      name: ENTRY.name,
      version,
      location: `node_modules/${ENTRY.name}`,
      registry: drift.registry ?? "https://registry.npmjs.org/",
      attestations: drift.attestations ?? {
        url: attestationUrl(version),
        provenance: { predicateType: "https://slsa.dev/provenance/v1" },
      },
      attestationBundles: auditBundles(provenance, drift),
    },
  ]
  return JSON.stringify({ invalid: drift.invalid ?? [], missing: drift.missing ?? [], verified })
}

function auditBundles(provenance, drift) {
  const publish = {
    predicateType: "https://github.com/npm/attestation/tree/main/specs/publish/v0.1",
    bundle: {
      mediaType: "application/vnd.dev.sigstore.bundle+json;version=0.2",
      verificationMaterial: {
        publicKey: { hint: drift.publishHint ?? "SHA256:test" },
        tlogEntries: [{}],
        timestampVerificationData: { rfc3161Timestamps: [] },
      },
      dsseEnvelope: {
        payload: Buffer.from("{}", "utf8").toString("base64"),
        payloadType: "application/vnd.in-toto+json",
        signatures: [{ sig: "npm-verified", keyid: drift.publishKeyid ?? "SHA256:test" }],
      },
    },
    signedAccessSignatureUrl: "",
  }
  if (drift.duplicateProvenance) return [publish, provenance, structuredClone(provenance)]
  if (drift.provenanceOnly) return [provenance]
  if (drift.duplicatePublish) return [publish, structuredClone(publish), provenance]
  return [publish, provenance]
}

function packageEntry(name) {
  const bytes = Buffer.from(`packed:${name}`)
  const sha512 = createHash("sha512").update(bytes).digest("hex")
  return {
    name,
    version: VERSION,
    filename: `${name.replace(/^@/u, "").replaceAll("/", "-")}-${VERSION}.tgz`,
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    sha512,
    npmIntegrity: `sha512-${Buffer.from(sha512, "hex").toString("base64")}`,
    access: "public",
  }
}

function npmSubjectName(name, version) {
  const [scope, packageName] = name.split("/")
  return `pkg:npm/${encodeURIComponent(scope)}/${packageName}@${version}`
}

function attestationUrl(version = VERSION) {
  return `https://registry.npmjs.org/-/npm/v1/attestations/@b4run%2fsdk@${version}`
}

const BATCH_CANDIDATE = Object.freeze({ ...CANDIDATE, ciWorkflow: "CI", ciCheck: "validate" })
const BATCH_ENTRIES = [ENTRY, packageEntry("@b4run/core"), packageEntry("create-b4-app")]
function batchOutput(entries = BATCH_ENTRIES) {
  const verified = entries.map((entry) => {
    const row = JSON.parse(auditOutput()).verified[0]
    row.name = entry.name
    row.version = entry.version
    row.location = `node_modules/${entry.name}`
    row.attestations.url = `https://registry.npmjs.org/-/npm/v1/attestations/${encodeURIComponent(entry.name)}@${entry.version}`
    const bundle = row.attestationBundles[1].bundle
    const statement = JSON.parse(Buffer.from(bundle.dsseEnvelope.payload, "base64"))
    statement.subject = [
      {
        name: entry.name.startsWith("@")
          ? npmSubjectName(entry.name, entry.version)
          : `pkg:npm/${entry.name}@${entry.version}`,
        digest: { sha512: entry.sha512 },
      },
    ]
    bundle.dsseEnvelope.payload = Buffer.from(JSON.stringify(statement)).toString("base64")
    return row
  })
  return JSON.stringify({ invalid: [], missing: [], verified })
}
async function batchVerifier(run, fileSystem = fs, signal = new AbortController().signal) {
  return createNpmAuditVerifier({
    fileSystem,
    signal,
    environment: {
      ...HOSTILE_CACHE_ENVIRONMENT,
      PATH: process.env.PATH ?? "",
      GITHUB_TOKEN: "secret",
      NPM_TOKEN: "secret",
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: "secret",
      B4_RECOVERY_POLICY_TOKEN: "secret",
      NODE_OPTIONS: "secret",
    },
    async runNpm(command, args, options) {
      if (args[0] === "--version") return { stdout: "11.17.0\n" }
      assert.equal(command, "npm")
      assert.deepEqual(args, [
        "audit",
        "signatures",
        "--no-package-lock",
        "--json",
        "--include-attestations",
      ])
      assert.deepEqual(options.acceptedExitCodes, [0, 1])
      assert.equal(options.signal, signal)
      for (const key of [
        "GITHUB_TOKEN",
        "NPM_TOKEN",
        "ACTIONS_ID_TOKEN_REQUEST_TOKEN",
        "B4_RECOVERY_POLICY_TOKEN",
        "NODE_OPTIONS",
      ])
        assert.equal(options.env[key], undefined)
      assert.equal(options.env.npm_config_ignore_scripts, "true")
      assert.equal(options.env.npm_config_prefer_online, "true")
      for (const key of Object.keys(HOSTILE_CACHE_ENVIRONMENT)) {
        if (key !== "npm_config_prefer_online") assert.equal(options.env[key], undefined, key)
      }
      return run(options)
    },
  })
}
test("published verification retries a settled transient once with a fresh complete audit", async () => {
  const input = { entries: BATCH_ENTRIES, candidate: BATCH_CANDIDATE }
  const unavailable = { exitCode: 1, stdout: errorOutput("E503") }
  const valid = { exitCode: 0, stdout: batchOutput() }
  for (const [first, second, expected] of [
    [unavailable, valid, 2],
    [unavailable, unavailable, 2],
    [{ exitCode: 1, stdout: errorOutput("EINTEGRITY") }, valid, 1],
    [{ exitCode: 1, stdout: errorOutput("E401") }, valid, 1],
    [{ exitCode: 0, stdout: batchOutput(BATCH_ENTRIES.slice(1)) }, valid, 1],
    [{ exitCode: 0, stdout: "{" }, valid, 1],
    [new Error("E503"), valid, 1],
  ]) {
    const roots = []
    const verifier = await batchVerifier(async ({ cwd }) => {
      roots.push(cwd)
      if (first instanceof Error) throw first
      return roots.length === 1 ? first : second
    })
    try {
      const result = verifyPublishedPackageBatch(verifier, input)
      if (first === unavailable && second === valid) {
        assert.equal((await result).length, BATCH_ENTRIES.length)
      } else {
        await assert.rejects(result)
      }
      assert.equal(roots.length, expected)
      assert.equal(new Set(roots).size, expected)
    } finally {
      await verifier.dispose()
    }
  }
})

test("batch audits the whole inventory once in a fresh exact tree on every call", async () => {
  const roots = []
  const verifier = await batchVerifier(async ({ cwd }) => {
    roots.push(cwd)
    const root = JSON.parse(await readFile(path.join(cwd, "package.json")))
    assert.deepEqual(
      root.dependencies,
      Object.fromEntries(BATCH_ENTRIES.map((e) => [e.name, e.version])),
    )
    assert.deepEqual((await readdir(cwd)).sort(), ["node_modules", "package.json"])
    assert.deepEqual((await readdir(path.join(cwd, "node_modules"))).sort(), [
      "@b4run",
      "create-b4-app",
    ])
    assert.deepEqual((await readdir(path.join(cwd, "node_modules/@b4run"))).sort(), ["core", "sdk"])
    for (const entry of BATCH_ENTRIES) {
      const leaf = path.join(cwd, "node_modules", entry.name)
      assert.deepEqual(await readdir(leaf), ["package.json"])
      assert.deepEqual(JSON.parse(await readFile(path.join(leaf, "package.json"))), {
        name: entry.name,
        version: entry.version,
      })
    }
    return { stdout: batchOutput(), exitCode: 0 }
  })
  try {
    for (let i = 0; i < 2; i++) {
      const results = await verifier.verifyPackages({
        entries: BATCH_ENTRIES,
        candidate: BATCH_CANDIDATE,
      })
      assert.deepEqual(
        results,
        BATCH_ENTRIES.map((entry) => ({
          name: entry.name,
          version: entry.version,
          ...parseNpmAuditSignatures(batchOutput(), { entry, candidate: BATCH_CANDIDATE }),
        })),
      )
      assert.ok(Object.isFrozen(results) && results.every(Object.isFrozen))
    }
    assert.equal(roots.length, 2)
    assert.notEqual(roots[0], roots[1])
  } finally {
    await verifier.dispose()
  }
  await assert.rejects(access(verifier.root))
  await assert.rejects(
    verifier.verifyPackages({ entries: BATCH_ENTRIES, candidate: BATCH_CANDIDATE }),
    /disposed/,
  )
})
for (const [label, mutate] of [
  ["missing", (a) => a.verified.pop()],
  ["extra", (a) => a.verified.push(a.verified[0])],
  [
    "duplicate",
    (a) => {
      a.verified[1] = a.verified[0]
    },
  ],
  [
    "foreign",
    (a) => {
      a.verified[1].name = "foreign"
    },
  ],
  [
    "null",
    (a) => {
      a.verified[1] = null
    },
  ],
  [
    "version",
    (a) => {
      a.verified[1].version = "0.8.21"
    },
  ],
  [
    "location",
    (a) => {
      a.verified[1].location = "node_modules/other"
    },
  ],
  [
    "invalid",
    (a) => {
      a.invalid = [null]
    },
  ],
  [
    "missing signatures",
    (a) => {
      a.missing = [null]
    },
  ],
  [
    "unknown root",
    (a) => {
      a.extra = []
    },
  ],
  [
    "unknown row",
    (a) => {
      a.verified[1].extra = []
    },
  ],
  [
    "untrusted provenance",
    (a) => {
      a.verified[1].attestationBundles[1].bundle.verificationMaterial.certificate.rawBytes =
        WRONG_NPM_PROVENANCE_CERTIFICATE
    },
  ],
])
  test(`batch rejects ${label} anywhere in whole audit stdout`, async () => {
    const audit = JSON.parse(batchOutput())
    mutate(audit)
    const verifier = await batchVerifier(async () => ({
      stdout: JSON.stringify(audit),
      exitCode: 0,
    }))
    try {
      await assert.rejects(
        verifier.verifyPackages({ entries: BATCH_ENTRIES, candidate: BATCH_CANDIDATE }),
        /audit|certificate|identity/,
      )
    } finally {
      await verifier.dispose()
    }
  })
for (const output of ["bad json", " ".repeat(2 * 1024 * 1024) + batchOutput()])
  test("batch bounds original stdout before parsing", async () => {
    const verifier = await batchVerifier(async () => ({ stdout: output, exitCode: 0 }))
    try {
      await assert.rejects(
        verifier.verifyPackages({ entries: BATCH_ENTRIES, candidate: BATCH_CANDIDATE }),
        /audit|output/,
      )
    } finally {
      await verifier.dispose()
    }
  })
test("batch rejects malformed complete inputs without invoking getters or filesystem work", async () => {
  let fsCalls = 0,
    getters = 0
  const fileSystem = Object.fromEntries(
    Object.entries(fs).map(([key, value]) => [
      key,
      typeof value === "function"
        ? (...args) => {
            fsCalls++
            return value(...args)
          }
        : value,
    ]),
  )
  const verifier = await batchVerifier(async () => {
    throw new Error("must not run")
  }, fileSystem)
  const getter = Object.defineProperty({}, "entries", {
    enumerable: true,
    get() {
      getters++
      return BATCH_ENTRIES
    },
  })
  try {
    for (const input of [
      getter,
      { entries: [], candidate: BATCH_CANDIDATE },
      { entries: Array(65).fill(ENTRY), candidate: BATCH_CANDIDATE },
      { entries: [ENTRY, ENTRY], candidate: BATCH_CANDIDATE },
      ...["../escape", "@scope/..", "node_modules", "favicon.ico", "a".repeat(215)].map((name) => ({
        entries: [packageEntry(name)],
        candidate: BATCH_CANDIDATE,
      })),
      { entries: [ENTRY, { ...ENTRY, version: "0.8.21" }], candidate: BATCH_CANDIDATE },
    ]) {
      const before = fsCalls
      await assert.rejects(verifier.verifyPackages(input))
      assert.equal(fsCalls, before)
    }
    assert.equal(getters, 0)
  } finally {
    await verifier.dispose()
  }
})
for (const stage of ["before", "after"])
  for (const drift of [
    "root bytes",
    "leaf bytes",
    "scope member",
    "nested dependency",
    "lockfile",
    "symlink",
  ])
    test(`batch detects ${stage} command tree drift: ${drift}`, async () => {
      let cwd,
        tampered = false,
        commands = 0
      async function tamper(directory) {
        if (tampered) return
        tampered = true
        if (drift === "root bytes") await writeFile(path.join(directory, "package.json"), "{}")
        if (drift === "leaf bytes")
          await writeFile(path.join(directory, "node_modules/@b4run/core/package.json"), "{}")
        if (drift === "scope member")
          await fs.mkdir(path.join(directory, "node_modules/@b4run/extra"))
        if (drift === "nested dependency")
          await fs.mkdir(path.join(directory, "node_modules/@b4run/core/node_modules"))
        if (drift === "lockfile") await writeFile(path.join(directory, "package-lock.json"), "{}")
        if (drift === "symlink") {
          const file = path.join(directory, "node_modules/@b4run/core/package.json")
          await fs.rename(file, path.join(directory, "outside.json"))
          await fs.symlink(path.join(directory, "outside.json"), file)
        }
      }
      const verifier = await batchVerifier(
        async ({ cwd: directory }) => {
          commands++
          cwd = directory
          if (stage === "after") await tamper(cwd)
          return { stdout: batchOutput(), exitCode: 0 }
        },
        {
          ...fs,
          async readFile(file, ...args) {
            if (stage === "before" && file.endsWith("package.json") && !tampered) {
              const directory = file.slice(0, file.indexOf("/package.json"))
              if (!directory.includes("node_modules")) await tamper(directory)
            }
            return fs.readFile(file, ...args)
          },
        },
      )
      try {
        await assert.rejects(
          verifier.verifyPackages({ entries: BATCH_ENTRIES, candidate: BATCH_CANDIDATE }),
        )
        assert.equal(commands, stage === "before" ? 0 : 1)
      } finally {
        await verifier.dispose()
      }
    })

test("batch snapshots every caller identity before asynchronous filesystem work", async () => {
  const entries = structuredClone(BATCH_ENTRIES),
    candidate = structuredClone(BATCH_CANDIDATE)
  const verifier = await batchVerifier(async () => ({ stdout: batchOutput(), exitCode: 0 }), {
    ...fs,
    async mkdtemp(prefix) {
      if (prefix.includes("/consumers/")) {
        entries[0].name = "foreign"
        candidate.commitSha = "f".repeat(40)
        entries.pop()
      }
      return fs.mkdtemp(prefix)
    },
  })
  try {
    const result = await verifier.verifyPackages({ entries, candidate })
    assert.equal(result.length, BATCH_ENTRIES.length)
    assert.equal(result[0].name, ENTRY.name)
    assert.equal(result[0].provenance.commitSha, COMMIT_SHA)
  } finally {
    await verifier.dispose()
  }
})
test("batch rejects nested accessors before filesystem use", async () => {
  let called = false
  const entry = { ...ENTRY }
  Object.defineProperty(entry, "sha512", {
    enumerable: true,
    get() {
      called = true
      return ENTRY.sha512
    },
  })
  const verifier = await batchVerifier(async () => {
    throw new Error("must not run")
  })
  try {
    await assert.rejects(verifier.verifyPackages({ entries: [entry], candidate: BATCH_CANDIDATE }))
    assert.equal(called, false)
  } finally {
    await verifier.dispose()
  }
})
test("fresh batch cannot reuse successful stdout after a later audit fails", async () => {
  let count = 0
  const verifier = await batchVerifier(async () => ({
    stdout: ++count === 1 ? batchOutput() : "{}",
    exitCode: 0,
  }))
  try {
    await verifier.verifyPackages({ entries: BATCH_ENTRIES, candidate: BATCH_CANDIDATE })
    await assert.rejects(
      verifier.verifyPackages({ entries: BATCH_ENTRIES, candidate: BATCH_CANDIDATE }),
      /audit/,
    )
    assert.equal(count, 2)
  } finally {
    await verifier.dispose()
  }
})
for (const stop of ["abort", "dispose"])
  test(`batch ${stop} denies late proof and cleanup waits for raw command settlement`, async () => {
    let start,
      finish,
      removed = 0
    const started = new Promise((r) => {
      start = r
    })
    const pending = new Promise((r) => {
      finish = r
    })
    const controller = new AbortController()
    const verifier = await batchVerifier(
      async () => {
        start()
        await pending
        return { stdout: batchOutput(), exitCode: 0 }
      },
      {
        ...fs,
        async rm(...args) {
          removed++
          return fs.rm(...args)
        },
      },
      controller.signal,
    )
    const work = verifier.verifyPackages({ entries: BATCH_ENTRIES, candidate: BATCH_CANDIDATE })
    await started
    if (stop === "abort") controller.abort()
    const disposal = verifier.dispose()
    assert.equal(verifier.dispose(), disposal)
    assert.equal(removed, 0)
    finish()
    await assert.rejects(work, /disposed|abort/)
    await disposal
    assert.equal(removed, 1)
    await assert.rejects(access(verifier.root))
  })
test("aborted batch does no filesystem work or command", async () => {
  const controller = new AbortController()
  const verifier = await batchVerifier(
    async () => {
      throw new Error("must not run")
    },
    fs,
    controller.signal,
  )
  controller.abort()
  try {
    await assert.rejects(
      verifier.verifyPackages({ entries: BATCH_ENTRIES, candidate: BATCH_CANDIDATE }),
      /abort/,
    )
  } finally {
    await verifier.dispose()
  }
})
test("factory removes its created root even when canonicalization fails", async () => {
  let created, removed
  await assert.rejects(
    batchVerifier(async () => {}, {
      ...fs,
      async mkdtemp(prefix) {
        created = await fs.mkdtemp(prefix)
        return created
      },
      async realpath() {
        throw new Error("canonicalization failed")
      },
      async rm(directory, options) {
        removed = directory
        return fs.rm(directory, options)
      },
    }),
    /canonicalization failed/,
  )
  try {
    assert.equal(removed, created)
    await assert.rejects(access(created))
  } finally {
    await fs.rm(created, { recursive: true, force: true })
  }
})

test("controlled 21-package captures reduce actual audit runner invocations from 42 to 2", async (t) => {
  const entries = [
    ...BATCH_ENTRIES,
    ...Array.from({ length: 18 }, (_, i) => packageEntry(`package-${i}`)),
  ]
  const counts = {}
  for (const mode of ["verifyPackage", "verifyPackages"]) {
    counts[mode] = { factories: 0, auditCommands: 0 }
    for (let capture = 0; capture < 2; capture++) {
      counts[mode].factories++
      const verifier = await batchVerifier(async () => {
        counts[mode].auditCommands++
        return { stdout: batchOutput(entries), exitCode: 0 }
      })
      try {
        if (mode === "verifyPackages")
          await verifier.verifyPackages({ entries, candidate: BATCH_CANDIDATE })
        else
          for (const entry of entries)
            await verifier.verifyPackage({ entry, candidate: BATCH_CANDIDATE })
      } finally {
        await verifier.dispose()
      }
    }
  }
  assert.deepEqual(counts, {
    verifyPackage: { factories: 2, auditCommands: 42 },
    verifyPackages: { factories: 2, auditCommands: 2 },
  })
  t.diagnostic(
    `Deterministic runner counts; not network or production latency: ${JSON.stringify(counts)}`,
  )
})

test("batch verifies the complete tree even when the audit command rejects", async () => {
  let readsAfterFailure = 0,
    failed = false
  const verifier = await batchVerifier(
    async () => {
      failed = true
      throw new Error("audit process failed")
    },
    {
      ...fs,
      async readFile(...args) {
        if (failed) readsAfterFailure++
        return fs.readFile(...args)
      },
    },
  )
  try {
    await assert.rejects(
      verifier.verifyPackages({ entries: BATCH_ENTRIES, candidate: BATCH_CANDIDATE }),
      /command-failure/,
    )
    assert.equal(readsAfterFailure, BATCH_ENTRIES.length + 1)
  } finally {
    await verifier.dispose()
  }
})

test("batch rejects unknown, missing, or malformed canonical entry and candidate fields before filesystem work", async () => {
  let fsCalls = 0
  const fileSystem = Object.fromEntries(
    Object.entries(fs).map(([key, value]) => [
      key,
      typeof value === "function"
        ? (...args) => {
            fsCalls++
            return value(...args)
          }
        : value,
    ]),
  )
  const verifier = await batchVerifier(
    async () => ({ stdout: batchOutput(), exitCode: 0 }),
    fileSystem,
  )
  const valid = {
    entries: structuredClone(BATCH_ENTRIES),
    candidate: structuredClone(BATCH_CANDIDATE),
  }
  const inputs = []
  for (const target of ["entry", "candidate"]) {
    const extra = structuredClone(valid)
    ;(target === "entry" ? extra.entries[0] : extra.candidate).unexpected = true
    inputs.push(extra)
    for (const field of Object.keys(target === "entry" ? ENTRY : BATCH_CANDIDATE)) {
      const missing = structuredClone(valid)
      delete (target === "entry" ? missing.entries[0] : missing.candidate)[field]
      inputs.push(missing)
    }
  }
  for (const drift of [
    { filename: "other.tgz" },
    { filename: "../escape.tgz" },
    { size: 0 },
    { size: 1.5 },
    { size: 33 * 1024 * 1024 },
    { sha256: "F".repeat(64) },
    { access: "restricted" },
  ]) {
    const input = structuredClone(valid)
    Object.assign(input.entries[0], drift)
    inputs.push(input)
  }
  for (const drift of [{ ciWorkflow: "Other" }, { ciCheck: "other" }]) {
    const input = structuredClone(valid)
    Object.assign(input.candidate, drift)
    inputs.push(input)
  }
  try {
    for (const input of inputs) {
      const before = fsCalls
      await assert.rejects(verifier.verifyPackages(input))
      assert.equal(fsCalls, before)
    }
  } finally {
    await verifier.dispose()
  }
})
for (const stage of ["before", "after"])
  test(`batch rejects actual FIFO package metadata ${stage} the command before reading it`, {
    skip: process.platform === "win32",
    timeout: 5000,
  }, async () => {
    let writer,
      closed,
      fifo,
      expectedBytes,
      replaced = false,
      fifoReads = 0,
      commands = 0
    async function replace(file) {
      if (replaced) return
      replaced = true
      expectedBytes = await fs.readFile(file)
      await fs.unlink(file)
      execFileSync("mkfifo", [file])
      fifo = file
    }
    const verifier = await batchVerifier(
      async ({ cwd }) => {
        commands++
        if (stage === "after")
          await replace(path.join(cwd, "node_modules/@b4run/core/package.json"))
        return { stdout: batchOutput(), exitCode: 0 }
      },
      {
        ...fs,
        async writeFile(file, ...args) {
          await fs.writeFile(file, ...args)
          if (stage === "before" && file.endsWith("node_modules/@b4run/core/package.json"))
            await replace(file)
        },
        async readFile(file, ...args) {
          if (file !== fifo) return fs.readFile(file, ...args)
          fifoReads++
          writer = spawn(
            process.execPath,
            [
              "-e",
              "require('node:fs').writeFileSync(process.argv[1], Buffer.from(process.argv[2], 'base64'))",
              file,
              expectedBytes.toString("base64"),
            ],
            { stdio: "ignore" },
          )
          closed = new Promise((resolve) => writer.once("close", resolve))
          const bytes = await fs.readFile(file, ...args)
          await closed
          return bytes
        },
      },
    )
    try {
      await assert.rejects(
        verifier.verifyPackages({ entries: BATCH_ENTRIES, candidate: BATCH_CANDIDATE }),
        /regular file/,
      )
      assert.equal(fifoReads, 0)
      assert.equal(commands, stage === "before" ? 0 : 1)
    } finally {
      if (writer?.exitCode === null) writer.kill("SIGKILL")
      if (closed) await closed
      await verifier.dispose()
    }
  })

test("legacy verifier dependencies need no lstat until a batch is requested", async () => {
  const fileSystem = { ...fs }
  delete fileSystem.lstat
  const verifier = await batchVerifier(
    async () => ({ stdout: auditOutput(), exitCode: 0 }),
    fileSystem,
  )
  try {
    assert.equal(
      (await verifier.verifyPackage({ entry: ENTRY, candidate: CANDIDATE })).status,
      "verified",
    )
    await assert.rejects(
      verifier.verifyPackages({ entries: BATCH_ENTRIES, candidate: BATCH_CANDIDATE }),
      /lstat/,
    )
  } finally {
    await verifier.dispose()
  }
})

const TRANSIENT_AUDIT_CODES = [
  "ETIMEDOUT",
  "ECONNRESET",
  "EAI_AGAIN",
  "E429",
  "E500",
  "E502",
  "E503",
  "E504",
]
const AUDIT_SECRET = "secret-marker-do-not-log"
function errorOutput(code) {
  return JSON.stringify({ error: { code, summary: AUDIT_SECRET, detail: AUDIT_SECRET } })
}
async function resultVerifier(result, logs, signal = new AbortController().signal) {
  return createNpmAuditVerifier({
    environment: {},
    signal,
    log: (value) => logs.push(value),
    async runNpm(_command, args) {
      if (args[0] === "--version") return { stdout: "11.17.0", exitCode: 0 }
      if (result instanceof Error) throw result
      return result
    },
  })
}
for (const code of TRANSIENT_AUDIT_CODES) {
  test(`exact ${code} is pending only for single audits and logs no output`, async () => {
    const logs = []
    const verifier = await resultVerifier(
      { exitCode: 1, stdout: errorOutput(code), stderr: AUDIT_SECRET },
      logs,
    )
    const root = verifier.root
    try {
      assert.deepEqual(await verifier.verifyPackage({ entry: ENTRY, candidate: CANDIDATE }), {
        status: "pending",
      })
      await assert.rejects(
        verifier.verifyPackages({ entries: BATCH_ENTRIES, candidate: BATCH_CANDIDATE }),
        (error) => {
          assert.equal(error.cause, undefined)
          assert.ok(!error.stack.includes(AUDIT_SECRET))
          return true
        },
      )
      assert.equal(logs.length, 2)
      assert.ok(
        logs.every((value) => value.code === code && value.event === "npm-audit-diagnostic"),
      )
      assert.ok(!JSON.stringify(logs).includes(AUDIT_SECRET))
    } finally {
      await verifier.dispose()
    }
    await assert.rejects(access(root))
  })
}
const rejectedAuditResults = [
  undefined,
  null,
  [],
  ...[undefined, null, 42].map((stdout) => ({ exitCode: 0, stdout })),
  ...[undefined, null, "0", 0.5, -1, 2, NaN].map((exitCode) => ({
    exitCode,
    stdout: auditOutput(),
  })),
  { exitCode: 1, stdout: auditOutput() },
  { exitCode: 0, stdout: errorOutput("ETIMEDOUT") },
  ...["E404", "E401", "E403", "EOTP", "E501", "E505", "UNKNOWN", AUDIT_SECRET].map((code) => ({
    exitCode: 1,
    stdout: errorOutput(code),
  })),
  ...[
    null,
    [],
    {},
    { code: "ETIMEDOUT" },
    { code: "ETIMEDOUT", summary: 1, detail: "" },
    { code: "ETIMEDOUT", summary: "", detail: null },
    { code: 1, summary: "", detail: "" },
    { code: "ETIMEDOUT", summary: "", detail: "", extra: AUDIT_SECRET },
  ].map((error) => ({ exitCode: 1, stdout: JSON.stringify({ error }) })),
  {
    exitCode: 1,
    stdout: JSON.stringify({
      error: { code: "ETIMEDOUT", summary: "", detail: "" },
      ...JSON.parse(auditOutput()),
    }),
  },
  ...[
    "",
    AUDIT_SECRET,
    `{"${AUDIT_SECRET}":`,
    "[]",
    "null",
    '"text"',
    JSON.stringify({ [AUDIT_SECRET]: true }),
    "x".repeat(NPM_AUDIT_OUTPUT_MAX_BYTES + 1),
  ].map((stdout) => ({ exitCode: 1, stdout })),
  ...["invalid", "missing"].flatMap((field) =>
    [0, 1].map((exitCode) => ({
      exitCode,
      stdout: JSON.stringify({
        ...JSON.parse(auditOutput()),
        [field]: [{ name: AUDIT_SECRET, version: AUDIT_SECRET }],
      }),
    })),
  ),
  new Error(AUDIT_SECRET, { cause: new Error(AUDIT_SECRET) }),
]
for (const [index, result] of rejectedAuditResults.entries()) {
  test(`audit command result ${index} fails closed without leaking output or causes`, async () => {
    const logs = []
    const verifier = await resultVerifier(result, logs)
    try {
      for (const operation of [
        () => verifier.verifyPackage({ entry: ENTRY, candidate: CANDIDATE }),
        () => verifier.verifyPackages({ entries: BATCH_ENTRIES, candidate: BATCH_CANDIDATE }),
      ])
        await assert.rejects(operation(), (error) => {
          assert.ok(!error.stack.includes(AUDIT_SECRET))
          assert.equal(error.cause, undefined)
          return true
        })
      assert.equal(logs.length, 2)
      assert.ok(JSON.stringify(logs).length < 1024)
      assert.ok(!JSON.stringify(logs).includes(AUDIT_SECRET))
    } finally {
      await verifier.dispose()
    }
  })
}

function propagationError(code, entry = ENTRY) {
  const summary =
    code === "ETARGET"
      ? `No matching version found for ${entry.name}@${entry.version}.`
      : `Not Found - GET https://registry.npmjs.org/-/npm/v1/attestations/${entry.name.replaceAll("/", "%2f")}@${entry.version} - Not found`
  return { code, summary, detail: AUDIT_SECRET }
}

for (const code of ["ETARGET", "E404"]) {
  for (const name of [ENTRY.name, "create-b4-app"]) {
    test(`exact ${code} propagation for ${name} is pending only in a single audit`, async () => {
      const entry = packageEntry(name)
      const logs = []
      const verifier = await resultVerifier(
        {
          exitCode: 1,
          stdout: JSON.stringify({ error: propagationError(code, entry) }),
        },
        logs,
      )
      try {
        assert.deepEqual(await verifier.verifyPackage({ entry, candidate: CANDIDATE }), {
          status: "pending",
        })
        await assert.rejects(
          verifier.verifyPackages({
            entries: BATCH_ENTRIES,
            candidate: BATCH_CANDIDATE,
          }),
        )
        assert.ok(logs.every((value) => value.code === code))
        assert.ok(!JSON.stringify(logs).includes(AUDIT_SECRET))
      } finally {
        await verifier.dispose()
      }
    })
  }
  for (const [label, mutate] of [
    ["wrong package", (e) => ({ ...e, summary: e.summary.replace("sdk", "other") })],
    ["wrong version", (e) => ({ ...e, summary: e.summary.replace(VERSION, "0.0.1") })],
    ["trailing data", (e) => ({ ...e, summary: `${e.summary} ${AUDIT_SECRET}` })],
    ["wrong case", (e) => ({ ...e, summary: e.summary.toLowerCase() })],
    ["conflicting exit", (e) => e],
  ]) {
    test(`${code} propagation rejects ${label}`, async () => {
      const logs = []
      const verifier = await resultVerifier(
        {
          exitCode: label === "conflicting exit" ? 0 : 1,
          stdout: JSON.stringify({ error: mutate(propagationError(code)) }),
        },
        logs,
      )
      try {
        await assert.rejects(verifier.verifyPackage({ entry: ENTRY, candidate: CANDIDATE }))
        assert.equal(logs[0].code, code)
        assert.ok(!JSON.stringify(logs).includes(AUDIT_SECRET))
      } finally {
        await verifier.dispose()
      }
    })
  }
}

for (const replacement of [
  "http://registry.npmjs.org",
  "https://registry.npmjs.org.evil.invalid",
  "https://secret@registry.npmjs.org",
  "https://registry.npmjs.org:443",
  "https://another-registry.invalid",
]) {
  test(`attestation E404 rejects altered registry ${replacement}`, async () => {
    const error = propagationError("E404")
    error.summary = error.summary.replace("https://registry.npmjs.org", replacement)
    const verifier = await resultVerifier({ exitCode: 1, stdout: JSON.stringify({ error }) }, [])
    try {
      await assert.rejects(verifier.verifyPackage({ entry: ENTRY, candidate: CANDIDATE }))
    } finally {
      await verifier.dispose()
    }
  })
}
for (const summary of [
  propagationError("E404").summary.replace("/-/npm/v1/attestations/", "/"),
  propagationError("E404").summary.replace(" - Not found", "?token=secret - Not found"),
  propagationError("E404").summary.replace(" - Not found", "#fragment - Not found"),
]) {
  test(`attestation E404 rejects altered path or URL suffix: ${summary}`, async () => {
    const verifier = await resultVerifier(
      {
        exitCode: 1,
        stdout: JSON.stringify({
          error: { ...propagationError("E404"), summary },
        }),
      },
      [],
    )
    try {
      await assert.rejects(verifier.verifyPackage({ entry: ENTRY, candidate: CANDIDATE }))
    } finally {
      await verifier.dispose()
    }
  })
}

for (const code of ["E401", "E403", "EOTP", "EINTEGRITY"]) {
  test(`observable fatal audit code ${code} never becomes retryable`, async () => {
    const logs = []
    const verifier = await resultVerifier({ exitCode: 1, stdout: errorOutput(code) }, logs)
    try {
      await assert.rejects(verifier.verifyPackage({ entry: ENTRY, candidate: CANDIDATE }))
      assert.equal(logs[0].code, code)
      assert.equal(logs[0].classification, "fatal-error-envelope")
      assert.ok(!JSON.stringify(logs).includes(AUDIT_SECRET))
    } finally {
      await verifier.dispose()
    }
  })
}

test("exact propagation errors can converge only to complete verified evidence", async () => {
  const results = [
    ...["ETARGET", "E404"].map((code) => ({
      exitCode: 1,
      stdout: JSON.stringify({ error: propagationError(code) }),
    })),
    { exitCode: 0, stdout: JSON.stringify({ invalid: [], missing: [], verified: [] }) },
    { exitCode: 0, stdout: auditOutput() },
  ]
  const verifier = await createNpmAuditVerifier({
    environment: { ...HOSTILE_CACHE_ENVIRONMENT },
    signal: new AbortController().signal,
    async runNpm(_command, args, options) {
      if (args[0] === "--version") return { exitCode: 0, stdout: "11.17.0" }
      assert.equal(options.env.npm_config_prefer_online, "true")
      return results.shift()
    },
  })
  try {
    assert.deepEqual(await verifier.verifyPackage({ entry: ENTRY, candidate: CANDIDATE }), {
      status: "pending",
    })
    assert.deepEqual(await verifier.verifyPackage({ entry: ENTRY, candidate: CANDIDATE }), {
      status: "pending",
    })
    assert.deepEqual(await verifier.verifyPackage({ entry: ENTRY, candidate: CANDIDATE }), {
      status: "pending",
    })
    assert.deepEqual(
      await verifier.verifyPackage({ entry: ENTRY, candidate: CANDIDATE }),
      parseNpmAuditSignatures(auditOutput(), { entry: ENTRY, candidate: CANDIDATE }),
    )
    assert.equal(results.length, 0)
  } finally {
    await verifier.dispose()
  }
})

test("historical npm proof consumes the complete official success and retains distinct authority", () => {
  const entry = TEST_MANIFEST.packages.find((entry) => entry.name === "create-b4-app")
  const context = {
    entry,
    candidate: TEST_CANDIDATE,
    manifest: TEST_MANIFEST,
    record: testRecord(),
    npmVersion: "11.17.0",
  }
  const command = {
    exitCode: 0,
    stdout: JSON.stringify(TEST_OFFICIAL_AUDIT),
    stderr: "",
  }

  const result = parseHistoricalNpmAuditResult(command, context)

  assert.equal(
    result.officialOutputSha256,
    createHash("sha256").update(command.stdout).digest("hex"),
  )
  assert.match(result.provenanceBundleSha256, /^[a-f0-9]{64}$/u)
  assert.equal(result.kind, "historical-provenance")
  assert.equal(result.keyedPublish.status, "unavailable")
  assert.equal(result.originalReceiptSha256, context.record.incident.originalReceiptSha256)
  assert.equal(result.policyRevision, "historical-0155-v1")
  assert.match(result.recordSha256, /^[a-f0-9]{64}$/u)
  assert.equal(result.signature, undefined)
  assert.ok(Object.isFrozen(result.provenance))
  assert.throws(() => parseNpmAuditSignatures(command.stdout, context), /bundle|publish/u)
})

test("historical npm proof rejects every different official outcome and package identity", () => {
  const entry = TEST_MANIFEST.packages.find((entry) => entry.name === "create-b4-app")
  const context = {
    entry,
    candidate: TEST_CANDIDATE,
    manifest: TEST_MANIFEST,
    record: testRecord(),
    npmVersion: "11.17.0",
  }
  const mutateAudit = [
    (a) => {
      a.verified = []
    },
    (a) => {
      a.verified.push(structuredClone(a.verified[0]))
    },
    (a) => {
      a.invalid = [{}]
    },
    (a) => {
      a.missing = [{}]
    },
    (a) => {
      a.extra = true
    },
    (a) => {
      a.verified[0].name = "other"
    },
    (a) => {
      a.verified[0].version = "0.15.7"
    },
    (a) => {
      a.verified[0].registry = "https://evil.invalid"
    },
    (a) => {
      a.verified[0].location = "other"
    },
    (a) => {
      a.verified[0].attestations.url = "https://evil.invalid"
    },
    (a) => {
      a.verified[0].attestationBundles = []
    },
    (a) => {
      a.verified[0].attestationBundles.push(structuredClone(a.verified[0].attestationBundles[0]))
    },
    (a) => {
      a.verified[0].attestationBundles[0].predicateType = "foreign"
    },
    (a) => {
      a.verified[0].attestationBundles[0].bundle.verificationMaterial.certificate.rawBytes =
        WRONG_NPM_PROVENANCE_CERTIFICATE
    },
    ...["subject", "source", "builder", "workflow", "ref"].map((field) => (a) => {
      const envelope = a.verified[0].attestationBundles[0].bundle.dsseEnvelope
      const statement = JSON.parse(Buffer.from(envelope.payload, "base64"))
      if (field === "subject") statement.subject[0].digest.sha512 = "a".repeat(128)
      if (field === "source")
        statement.predicate.buildDefinition.resolvedDependencies[0].digest.gitCommit = "a".repeat(
          40,
        )
      if (field === "builder") statement.predicate.runDetails.builder.id = "foreign"
      if (field === "workflow")
        statement.predicate.buildDefinition.externalParameters.workflow.path = "foreign"
      if (field === "ref")
        statement.predicate.buildDefinition.externalParameters.workflow.ref = "refs/tags/v0.15.7"
      envelope.payload = Buffer.from(JSON.stringify(statement)).toString("base64")
    }),
  ]
  for (const mutate of mutateAudit) {
    const output = structuredClone(TEST_OFFICIAL_AUDIT)
    mutate(output)

    assert.throws(() =>
      parseHistoricalNpmAuditResult(
        { exitCode: 0, stdout: JSON.stringify(output), stderr: "" },
        context,
      ),
    )
  }
  for (const command of [
    { exitCode: 1, stdout: JSON.stringify(TEST_OFFICIAL_AUDIT) },
    { exitCode: 1, stdout: errorOutput("E503") },
    { exitCode: 1, stdout: errorOutput("E401") },
    { exitCode: 0, stdout: "{" },
    { exitCode: 0, stdout: JSON.stringify(TEST_OFFICIAL_AUDIT), stderr: {} },
  ]) {
    assert.throws(() => parseHistoricalNpmAuditResult(command, context))
  }
  for (const change of [
    { npmVersion: "11.16.0" },
    { entry: { ...entry, name: "other" } },
    { candidate: { ...TEST_CANDIDATE, version: "0.15.7" } },
    { candidate: { ...TEST_CANDIDATE, commitSha: "a".repeat(40) } },
    { record: null },
    { manifest: null },
  ]) {
    assert.throws(() =>
      parseHistoricalNpmAuditResult(
        { exitCode: 0, stdout: JSON.stringify(TEST_OFFICIAL_AUDIT) },
        { ...context, ...change },
      ),
    )
  }
})

test("isolated historical npm method does not weaken ordinary publisher verification", async () => {
  const entry = TEST_MANIFEST.packages.find((entry) => entry.name === "create-b4-app")
  const verifier = await createNpmAuditVerifier({
    runNpm: async (_command, args) =>
      args[0] === "--version"
        ? { stdout: "11.17.0\n", exitCode: 0 }
        : {
            stdout: JSON.stringify(TEST_OFFICIAL_AUDIT),
            stderr: "",
            exitCode: 0,
          },
    environment: {},
    signal: new AbortController().signal,
  })
  try {
    const context = {
      entry,
      candidate: TEST_CANDIDATE,
      manifest: TEST_MANIFEST,
      record: testRecord(),
      npmVersion: "11.17.0",
    }

    assert.equal((await verifier.verifyHistoricalPackage(context)).kind, "historical-provenance")
    await assert.rejects(verifier.verifyPackage(context), /invalid-evidence/u)
  } finally {
    await verifier.dispose()
  }
})

test("historical verifier rejects cancelled observations and never returns a late proof", async () => {
  const entry = TEST_MANIFEST.packages.find((entry) => entry.name === "create-b4-app")
  const input = { entry, candidate: TEST_CANDIDATE, manifest: TEST_MANIFEST, record: testRecord() }
  const controller = new AbortController()
  let resolveAudit
  let entered
  const started = new Promise((resolve) => {
    entered = resolve
  })
  const pending = new Promise((resolve) => {
    resolveAudit = resolve
  })
  const verifier = await createNpmAuditVerifier({
    environment: {},
    signal: controller.signal,
    runNpm: async (_command, args) => {
      if (args[0] === "--version") return { stdout: "11.17.0\n", exitCode: 0 }
      entered()
      return pending
    },
  })
  try {
    const work = verifier.verifyHistoricalPackage(input)
    await started
    controller.abort()
    resolveAudit({ stdout: JSON.stringify(TEST_OFFICIAL_AUDIT), stderr: "", exitCode: 0 })

    await assert.rejects(work)
    await assert.rejects(verifier.verifyHistoricalPackage(input))
  } finally {
    await verifier.dispose()
  }
})

test("historical npm parser rejects command accessors before parsing or hashing different values", () => {
  const context = {
    entry: TEST_MANIFEST.packages.find((entry) => entry.name === "create-b4-app"),
    candidate: TEST_CANDIDATE,
    manifest: TEST_MANIFEST,
    record: testRecord(),
    npmVersion: "11.17.0",
  }
  for (const key of ["stdout", "exitCode", "stderr"]) {
    const command = { exitCode: 0, stdout: JSON.stringify(TEST_OFFICIAL_AUDIT), stderr: "" }
    const original = command[key]
    let reads = 0
    Object.defineProperty(command, key, {
      enumerable: true,
      get() {
        reads++
        return reads === 1 ? original : key === "stdout" ? "unrelated output" : original
      },
    })

    assert.throws(() => parseHistoricalNpmAuditResult(command, context))
    assert.equal(reads, 0)
  }
})

test("historical npm parser rejects context and nested accessors without invoking them", () => {
  for (const key of ["entry", "candidate", "record", "manifest", "npmVersion", "nestedEntryName"]) {
    const context = {
      entry: structuredClone(
        TEST_MANIFEST.packages.find((entry) => entry.name === "create-b4-app"),
      ),
      candidate: TEST_CANDIDATE,
      manifest: TEST_MANIFEST,
      record: testRecord(),
      npmVersion: "11.17.0",
    }
    const object = key === "nestedEntryName" ? context.entry : context
    const field = key === "nestedEntryName" ? "name" : key
    const original = object[field]
    let reads = 0
    Object.defineProperty(object, field, {
      enumerable: true,
      get() {
        reads++
        return original
      },
    })
    const command = { exitCode: 0, stdout: JSON.stringify(TEST_OFFICIAL_AUDIT), stderr: "" }

    assert.throws(() => parseHistoricalNpmAuditResult(command, context))
    assert.equal(reads, 0)
  }
})

test("incident read-only verification selects ordinary or historical from the same successful command", async () => {
  const entry = TEST_MANIFEST.packages.find((entry) => entry.name === "create-b4-app")
  let auditCalls = 0
  const verifier = await createNpmAuditVerifier({
    runNpm: async (_command, args) => {
      if (args[0] === "--version") return { stdout: "11.17.0\n", exitCode: 0 }
      auditCalls++
      return { stdout: JSON.stringify(TEST_OFFICIAL_AUDIT), stderr: "", exitCode: 0 }
    },
    environment: {},
    signal: new AbortController().signal,
  })
  try {
    const result = await verifier.verifyIncidentPackage({
      entry,
      candidate: TEST_CANDIDATE,
      manifest: TEST_MANIFEST,
      record: testRecord(),
    })

    assert.equal(result.kind, "historical-provenance")
    assert.equal(auditCalls, 1)
    await assert.rejects(verifier.verifyPackage({ entry, candidate: TEST_CANDIDATE }))
  } finally {
    await verifier.dispose()
  }
})

test("incident read-only parser preserves an actual two-bundle official proof and rejects failed same-output commands", async () => {
  const entry = TEST_MANIFEST.packages.find((entry) => entry.name === "create-b4-app")
  const output = structuredClone(TEST_OFFICIAL_AUDIT)
  output.verified[0].attestationBundles = auditBundles(output.verified[0].attestationBundles[0], {})
  const command = { stdout: JSON.stringify(output), stderr: "", exitCode: 0 }
  const context = {
    entry,
    candidate: TEST_CANDIDATE,
    record: testRecord(),
    manifest: TEST_MANIFEST,
    npmVersion: "11.17.0",
  }

  assert.deepEqual(
    parseIncidentNpmAuditResult(command, context),
    parseNpmAuditSignatures(command.stdout, context),
  )
  assert.throws(() => parseHistoricalNpmAuditResult(command, context))
  for (const altered of [
    { ...command, exitCode: 1 },
    { ...command, exitCode: 42 },
    { ...command, stderr: 5 },
  ])
    assert.throws(() => parseIncidentNpmAuditResult(altered, context))
  let calls = 0
  const verifier = await createNpmAuditVerifier({
    environment: {},
    signal: new AbortController().signal,
    runNpm: async (_command, args) => {
      if (args[0] === "--version") return { stdout: "11.17.0\n", exitCode: 0 }
      calls++
      return command
    },
  })
  try {
    assert.equal((await verifier.verifyIncidentPackage(context)).signature.status, "valid")
    assert.equal(calls, 1)
  } finally {
    await verifier.dispose()
  }
})

test("ordinary current0157 rejects provenance-only output even when package metadata identifies0157", () => {
  const output = structuredClone(TEST_OFFICIAL_AUDIT)
  output.verified[0].version = "0.15.7"
  output.verified[0].attestations.url = output.verified[0].attestations.url.replace(
    "0.15.5",
    "0.15.7",
  )
  const entry = {
    ...TEST_MANIFEST.packages.find((row) => row.name === "create-b4-app"),
    version: "0.15.7",
  }
  const candidate = {
    version: "0.15.7",
    commitSha: "e67a92e4dc3b0f5ffc884ecee3fa8d87d5d788c4",
    publisherWorkflow: ".github/workflows/release.yml",
  }

  assert.throws(
    () => parseNpmAuditSignatures(JSON.stringify(output), { entry, candidate }),
    /bundle set is missing or ambiguous/u,
  )
})

test("raw incident capture uses fresh official consumers without future record authority", async () => {
  const directories = []
  const command = { stdout: JSON.stringify(TEST_OFFICIAL_AUDIT), stderr: "", exitCode: 0 }
  const verifier = await batchVerifier(async ({ cwd }) => {
    directories.push(cwd)
    return command
  })
  const input = {
    entry: TEST_MANIFEST.packages.find((entry) => entry.name === "create-b4-app"),
    candidate: TEST_CANDIDATE,
  }

  try {
    const first = await verifier.captureIncidentPackageCommand(input)
    const second = await verifier.captureIncidentPackageCommand(input)

    assert.deepEqual(first, command)
    assert.deepEqual(second, command)
    assert.equal(Object.isFrozen(first), true)
    assert.notEqual(directories[0], directories[1])
    assert.equal(first.recordSha256, undefined)
    assert.equal(first.kind, undefined)
  } finally {
    await verifier.dispose()
  }
})

test("raw incident capture fails closed without retaining failed or credential-bearing diagnostics", async () => {
  const secret = "test-credential-never-retained"
  for (const result of [
    { stdout: JSON.stringify(TEST_OFFICIAL_AUDIT), stderr: "", exitCode: 1 },
    { stdout: JSON.stringify(TEST_OFFICIAL_AUDIT), stderr: secret, exitCode: 0 },
    {
      stdout: JSON.stringify({ error: { code: "E401", summary: secret, detail: secret } }),
      exitCode: 1,
    },
  ]) {
    const verifier = await batchVerifier(async () => result)

    try {
      await assert.rejects(
        verifier.captureIncidentPackageCommand({
          entry: TEST_MANIFEST.packages.find((entry) => entry.name === "create-b4-app"),
          candidate: TEST_CANDIDATE,
        }),
        (error) => !String(error).includes(secret),
      )
    } finally {
      await verifier.dispose()
    }
  }
})

test("raw capture denies late output after cancellation and disposal waits for the actual command", async () => {
  const abort = new AbortController()
  let resolveCommand, started
  const ready = new Promise((resolve) => {
    started = resolve
  })
  const verifier = await batchVerifier(
    () => {
      started()
      return new Promise((resolve) => {
        resolveCommand = resolve
      })
    },
    fs,
    abort.signal,
  )
  const work = verifier.captureIncidentPackageCommand({
    entry: TEST_MANIFEST.packages.find((entry) => entry.name === "create-b4-app"),
    candidate: TEST_CANDIDATE,
  })
  await ready
  abort.abort()
  let disposed = false
  const disposal = verifier.dispose().then(() => {
    disposed = true
  })

  assert.equal(disposed, false)
  resolveCommand({ stdout: JSON.stringify(TEST_OFFICIAL_AUDIT), stderr: "", exitCode: 0 })

  await assert.rejects(work)
  await disposal
  assert.equal(disposed, true)
})
