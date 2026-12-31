import { readFileSync } from "node:fs"
import { join } from "node:path"
import { compile } from "@mdx-js/mdx"
import matter from "gray-matter"
import { describe, expect, it } from "vitest"
import { webContentRoot } from "../../../../../lib/content-root"
import capture from "./capture.json"
import { ALWAYS, HANDOVER, OPENING_CASE, OPENING_STEP, THREAD_CASES } from "./scenario"
import shown from "./shown.json"

interface MdxNode {
  readonly name?: string | null
  readonly children?: readonly MdxNode[]
}

const { threads, always, handover } = capture
const factsOf = (facts: readonly { readonly name: string; readonly value: string }[]) =>
  Object.fromEntries(facts.map(({ name, value }) => [name, value]))

describe("the recording", () => {
  it("is of the published 0.13.0 packages, with 0.12.0 as the before", () => {
    const at = (version: string) =>
      Object.fromEntries(
        ["cli", "sdk", "sandbox", "testing"].map((name) => [`@b4run/${name}`, version]),
      )
    expect(capture.packages).toEqual({ before: at("0.12.0"), current: at("0.13.0") })
  })

  it("reaches the figures as the part of it they show", () => {
    expect(shown.threads).toEqual(threads)
    expect(shown.always).toEqual({ before: always.before, after: always.after })
    expect(handover).toMatchObject(shown.handover)
  })
})

describe("which sandbox a thread gets", () => {
  it("opens on the thread whose target was edited later", () => {
    expect(OPENING_CASE).toBe("changed")
    expect(THREAD_CASES.map(({ id, label }) => [id, label])).toEqual([
      ["small", "small"],
      ["large", "large"],
      ["unknown", "medium"],
      ["changed", "small, table edited later"],
    ])
  })

  it.each([
    ["small", threads.targets.small, threads.small],
    ["large", threads.targets.large, threads.large],
    ["changed", threads.changedTargets.small, threads.smallLater],
  ] as const)("%s shows the table and the container as recorded", (id, target, thread) => {
    const shownCase = THREAD_CASES.find((candidate) => candidate.id === id)
    expect(factsOf(shownCase?.target ?? [])).toEqual({
      image: target.image,
      memory: `${target.memoryMb} MB`,
    })
    expect(factsOf(shownCase?.thread ?? [])).toEqual({
      image: thread.container.image,
      memory: `${thread.container.memoryMb} MB`,
      network: thread.container.network,
      allowed: "npm test",
    })
    // What B4.run stored and what Docker ran agree.
    expect(thread.record).toEqual({
      version: 1,
      image: thread.container.image,
      policy: { resources: { memoryMb: thread.container.memoryMb } },
      permissions: { allow: { bash: ["npm test"] } },
    })
  })

  it("keeps an existing thread as it was, and gives a new one the edited target", () => {
    expect(threads.smallLater).toEqual({
      status: threads.small.status,
      container: threads.small.container,
      record: threads.small.record,
    })
    expect(threads.newSmall.container).toMatchObject(threads.changedTargets.small)
    expect(threads.changedTargets.small).not.toEqual(threads.targets.small)
  })

  it("creates a thread that names no known target, then refuses its first run", () => {
    expect(threads.unknown).toMatchObject({ created: 200, status: 500, record: null })
    // A stream has already answered 200, so it carries the error in its last event.
    expect(threads.unknown.stream).toEqual({ status: 200, error: threads.unknown.message })
    const unknown = THREAD_CASES.find(({ id }) => id === "unknown")
    expect(factsOf(unknown?.thread ?? [])).toEqual({
      record: "none",
      error: threads.unknown.message,
    })
  })
})

describe("who an Always answer applies to", () => {
  it("is asked for once per thread only when the resolver returns permissions", () => {
    const secondAsked = (side: { readonly otherThread: { readonly asked: readonly unknown[] } }) =>
      side.otherThread.asked.length
    expect(secondAsked(always.before)).toBe(0)
    expect(secondAsked(always.after)).toBe(1)
    // The post says so: without permissions, 0.13 still shares the grant.
    expect(secondAsked(always.withoutPermissions)).toBe(0)
  })

  it.each(["before", "after", "withoutPermissions"] as const)(
    "%s: the first call asked, and the thread's next turn did not",
    (side) => {
      expect(always[side].firstCall.asked).toHaveLength(1)
      expect(always[side].afterAlways.answers).toHaveLength(1)
      expect(always[side].sameThreadLater.asked).toEqual([])
      expect(always[side].sameThreadLater.answers).toHaveLength(1)
    },
  )

  it("is saved where the figure says, and goes with its thread", () => {
    expect(always.before.permissionsFile.allow).toEqual({ bash: ["npm install"] })
    expect(always.after.permissionsFile).toBeNull()
    expect(always.after.threadGrants).toEqual({ first: { bash: ["npm install"] }, second: {} })
    expect(always.after.grantsAfterDelete).toEqual({})
    expect(ALWAYS.before.saved).toBe(".b4/permissions.json, for the app")
    expect(ALWAYS.after.saved).toBe("thread A's record")
  })

  it("shows the second thread running in 0.12 and asking in 0.13", () => {
    expect([ALWAYS.before, ALWAYS.after].map(({ calls }) => calls.map(({ row }) => row))).toEqual([
      ["Asks. The reviewer answers Always.", "Runs without asking."],
      ["Asks. The reviewer answers Always.", "Asks the reviewer again."],
    ])
  })
})

describe("the handover", () => {
  it("shows the recorded answers in order and opens on the refusal", () => {
    expect(HANDOVER.map(({ caller, status }) => [caller, status])).toEqual([
      ["controller", handover.upload.status],
      ["another caller", handover.refusedCreate.status],
      ["controller", handover.create.status],
      ["controller", handover.firstRun.status],
      ["controller", handover.read.status],
    ])
    expect(HANDOVER[OPENING_STEP]?.status).toBe(403)
  })

  it("compares digests the recording agrees on", () => {
    const start = `${handover.digest.slice(0, 12)}…`
    expect(handover.upload.body.digest).toBe(handover.digest)
    expect(handover.read.sourceDigest).toBe(handover.digest)
    expect(HANDOVER[0]?.request).toBe(`PUT /workspace/sources/${start}`)
    expect(HANDOVER.flatMap(({ facts }) => facts.map(({ value }) => value))).toEqual([
      start,
      "created",
      start,
      "thread_access_denied",
      start,
      "replaced 1 occurrence in src/add.js at line 1",
      "exit code 0",
      start,
      "export const add = (a, b) => a + b",
    ])
  })

  it("is backed by what the post says beside it", () => {
    expect(handover.before).toContain("a - b")
    expect(handover.wrongBytes.body.error.details.code).toBe("digest_mismatch")
    expect(handover.refusedRead).toMatchObject({ status: 404, code: "thread_not_found" })
    expect(handover.otherSource.code).toBe("source_mismatch")
    // Stored bytes changed after the create: the first run checks them again.
    expect(JSON.stringify(handover.tamperedRun)).toContain("Source bundle digest mismatch")
    // node:24-slim has no Git.
    expect(JSON.stringify(handover.baselineRun)).toContain("spawnSync git ENOENT")
  })
})

describe("the post", () => {
  const post = readFileSync(
    join(webContentRoot(), "blog/2026-09-30-b4-0-13-a-sandbox-per-thread.mdx"),
    "utf8",
  )

  it.each(["ThreadSandboxes", "AlwaysScope", "WorkspaceHandover"])(
    "uses %s once, inside a Figure",
    async (name) => {
      const parents: (string | null | undefined)[] = []
      const visit = (node: MdxNode) => {
        for (const child of node.children ?? []) {
          if (child.name === name) parents.push(node.name)
          visit(child)
        }
      }
      await compile(matter(post).content, {
        remarkPlugins: [() => (tree: unknown) => visit(tree as MdxNode)],
      })
      expect(parents).toEqual(["Figure"])
    },
  )

  it("shows the targets the figure was recorded with", () => {
    for (const [name, { image, memoryMb }] of Object.entries(threads.targets))
      expect(post).toContain(`${name}: { image: "${image}", memoryMb: ${memoryMb} }`)
  })

  it.each([
    ALWAYS.command,
    ".b4/permissions.json",
    `\`runs/wait\` answers \`${threads.unknown.status}\``,
    `\`runs/stream\` answers \`${threads.unknown.stream.status}\``,
    `\`${handover.refusedCreate.status}\``,
    "a - b",
  ])("says %s", (words) => {
    expect(post).toContain(words)
  })

  it("keeps the upgrade notes under what still needs care, with their anchor", () => {
    const headings: readonly string[] = post.match(/^##+ .*$/gm) ?? []
    const care = headings.indexOf("## What still needs care")
    expect(headings.slice(care, care + 3)).toEqual([
      "## What still needs care",
      "### Upgrade notes",
      "## Conclusion",
    ])
  })
})
