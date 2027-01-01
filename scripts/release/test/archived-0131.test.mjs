import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { archived0131, matches0131Assets } from "../archived-0131.mjs"

const candidate = { version: "0.13.1", commitSha: "cb923852da55deffed1fc09a69d19f62184be79e" }
const release = {
  id: 401575313,
  immutable: true,
  draft: false,
  prerelease: false,
  tag_name: "v0.13.1",
  target_commitish: "main",
  name: "B4 v0.13.1",
}
const bodySha256 = "0779c45a181356a6ea4c781fcd475b5cade1dc4a7c0dd507a6db04ec2de5c996"
const tag = {
  ref: "refs/tags/v0.13.1",
  object: { type: "tag", sha: "69d1640029b9dee98ec4efc2021c560e71574588" },
}
const missing = (operation) => ({
  operation,
  status: "AMBIGUOUS",
  httpStatus: 404,
  code: "NOT_FOUND_OR_HIDDEN",
})
const github = {
  getActionsRunAttempt: () => missing("actions-run-attempt"),
  listActionsRunJobs: () => missing("actions-run-jobs"),
}
const empty = { status: "PRESENT", value: [] }
const input = {
  candidate,
  release,
  bodySha256,
  github,
  refs: [tag],
  histories: [empty, empty, empty, empty],
}
test("only the exact archived 0.13.1 release can use its sealed receipts during discovery", async () => {
  const calls = []
  assert.equal(
    await archived0131({
      ...input,
      github: {
        getActionsRunAttempt(args) {
          calls.push(args)
          return github.getActionsRunAttempt()
        },
        listActionsRunJobs(args) {
          calls.push(args)
          return github.listActionsRunJobs()
        },
      },
    }),
    true,
  )
  for (const runId of [36968478820, 36970154863, 36972786713]) {
    assert.deepEqual(
      calls.filter((c) => c.runId === runId),
      [{ runId, attempt: 1 }, { runId }],
    )
  }
  for (const change of [
    { release: null },
    { bodySha256: "f".repeat(64) },
    { refs: [] },
    { refs: [tag, tag] },
    { candidate: { ...candidate, version: "0.15.20" } },
    { candidate: { ...candidate, commitSha: "a".repeat(40) } },
    ...[
      { draft: true },
      { immutable: false },
      { id: 401575314 },
      { tag_name: "v0.13.2" },
      { prerelease: true },
    ].map((v) => ({ release: { ...release, ...v } })),
    { histories: [empty, empty, empty, { status: "PRESENT", value: [{}] }] },
    { histories: [empty, empty, empty, { status: "ERROR" }] },
  ])
    assert.equal(await archived0131({ ...input, ...change }), false)
})

test("one available, malformed or rate-limited Actions response blocks archival proof", async () => {
  for (const key of Object.keys(github)) {
    for (const status of [
      { httpStatus: 429 },
      { code: "RATE_LIMITED" },
      { status: "PRESENT", httpStatus: 200, value: [], code: null },
      { extra: 1 },
    ]) {
      const reader = {
        ...github,
        [key](args) {
          const result = github[key]()
          return args.runId === 36972786713 ? { ...result, ...status } : result
        },
      }
      assert.equal(await archived0131({ ...input, github: reader }), false)
    }
  }
})

test("the reviewed asset set binds every name, ID, size and digest independent of order", () => {
  const assets = JSON.parse(
    readFileSync(new URL("./fixtures/0131-assets.json", import.meta.url)),
  ).map(([name, id, size, sha256]) => ({ name, id, size, sha256 }))
  assert.equal(matches0131Assets(assets.reverse()), true)
  assert.equal(matches0131Assets(assets.slice(1)), false)
  assert.equal(matches0131Assets([...assets, assets[0]]), false)
  for (const change of [{ id: 1 }, { size: 3 }, { name: "wrong" }, { sha256: "a".repeat(64) }]) {
    assert.equal(matches0131Assets([{ ...assets[0], ...change }, ...assets.slice(1)]), false)
  }
})
