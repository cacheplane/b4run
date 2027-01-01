import { createHash } from "node:crypto"
import { normalizeAdapterEnvelope } from "./adapter-normalize.mjs"

// Only for terminal discovery. The signed manifest seals CI 36968478820,
// the smoke receipts seal 36970154863 and the independent audit seals
// 36972786713. Never infer a successful run from an unavailable API.
export async function archived0131({ candidate, release, bodySha256, refs, histories, github }) {
  if (
    candidate.version !== "0.13.1" ||
    candidate.commitSha !== "cb923852da55deffed1fc09a69d19f62184be79e" ||
    !matches0131Release(release, bodySha256) ||
    !Array.isArray(refs) ||
    histories.length !== 4 ||
    !histories.every(
      ({ status, value }) => status === "PRESENT" && Array.isArray(value) && value.length === 0,
    )
  )
    return false
  const tags = refs.filter((item) => item.ref === "refs/tags/v0.13.1")
  if (
    tags.length !== 1 ||
    tags[0].object?.type !== "tag" ||
    tags[0].object.sha !== "69d1640029b9dee98ec4efc2021c560e71574588"
  )
    return false

  for (const runId of [36968478820, 36970154863, 36972786713]) {
    if (
      !missing(await github.getActionsRunAttempt({ runId, attempt: 1 }), "actions-run-attempt") ||
      !missing(await github.listActionsRunJobs({ runId }), "actions-run-jobs")
    )
      return false
  }
  return true
}

export function matches0131Release(release, bodySha256) {
  return (
    release?.id === 401575313 &&
    release.draft === false &&
    release.prerelease === false &&
    release.immutable === true &&
    release.tag_name === "v0.13.1" &&
    release.name === "B4 v0.13.1" &&
    release.target_commitish === "main" &&
    bodySha256 === "0779c45a181356a6ea4c781fcd475b5cade1dc4a7c0dd507a6db04ec2de5c996"
  )
}

function missing(response, operation) {
  const result = normalizeAdapterEnvelope(response, {
    source: "github",
    operation,
    payloadKey: "value",
  })
  return (
    response?.status === "AMBIGUOUS" &&
    result.status === "AMBIGUOUS" &&
    result.httpStatus === 404 &&
    result.code === "NOT_FOUND_OR_HIDDEN"
  )
}

// Pin the whole independently checked inventory, including both matching audit
// receipts. The observer still downloads and verifies each asset and npm package.
export function matches0131Assets(assets) {
  const index = assets.map(({ name, id, size, sha256 }) => [name, String(id), size, sha256])
  index.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return (
    index.length === 52 &&
    createHash("sha256").update(JSON.stringify(index)).digest("hex") ===
      "efeab011aee597a1655c80883656f3c8b95bc55372f759758f49d364c66f0e1e"
  )
}
