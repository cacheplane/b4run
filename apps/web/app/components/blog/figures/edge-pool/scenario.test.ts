import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { compile } from "@mdx-js/mdx"
import matter from "gray-matter"
import { afterEach, describe, expect, it } from "vitest"
import { webContentRoot } from "../../../../../lib/content-root"
import capture from "./capture.json"
import { LIFETIME_STEPS, OPENING_POOL, OPENING_STEP, POOLS, USES_AFTER_LAST_TEXT } from "./scenario"
import shown from "./shown.json"
import { toShown } from "./to-shown"

interface MdxNode {
  readonly name?: string | null
  readonly children?: readonly MdxNode[]
}

const webRoot = resolve(webContentRoot(), "..")
const post = readFileSync(join(webContentRoot(), "blog/2026-08-09-b4-at-the-edge.mdx"), "utf8")
/** The post's code block with this title. */
const codeBlock = (title: string) =>
  post.split(`title="${title}"\n`)[1]?.split("```")[0] ?? `no block titled ${title}`

const { module: moduleScope, request: perRequest } = capture.pools
const HUNG =
  "The Workers runtime canceled this request because it detected that your Worker's code had hung and would never generate a response."

describe("the recording", () => {
  it("names what it ran on, as the post does", () => {
    expect(capture.recordedOn).toBe("2026-12-31")
    expect(capture.versions["@b4run/cli"]).toBe("0.15.19")
    expect(post).toContain(`**B4.run ${capture.versions["@b4run/cli"]}**`)
  })

  it("reaches the figures as the part of it they show", () => {
    expect(shown).toEqual(toShown(capture))
  })

  it("has all four requests answer with a pool per request", () => {
    expect(
      perRequest.map(({ status, reply, lastEvent, modelCalls, handedConnectionsOf, errors }) => [
        status,
        reply,
        lastEvent,
        modelCalls,
        handedConnectionsOf,
        errors,
      ]),
    ).toEqual(
      ["one", "two", "three", "four"].map((number, index) => [
        200,
        `Hello, request ${number}.`,
        "RUN_FINISHED",
        1,
        [index + 1],
        [],
      ]),
    )
  })

  it("has workerd cancel requests two to four with the pool at module scope", () => {
    expect(
      moduleScope.map(({ status, modelCalls, handedConnectionsOf }) => [
        status,
        modelCalls,
        handedConnectionsOf,
      ]),
    ).toEqual([
      [200, 1, [1]],
      [500, 0, [1]],
      [500, 0, [1]],
      [500, 0, [1]],
    ])
    for (const { error, errors } of moduleScope.slice(1)) {
      expect(error).toContain(HUNG)
      expect(errors.join("\n")).toContain("Cannot perform I/O on behalf of a different request.")
    }
  })
})

describe("the figure of four requests", () => {
  it("opens on module scope and shows each request as recorded", () => {
    expect(OPENING_POOL).toBe("module")
    for (const { id, requests } of POOLS) {
      expect(requests.map(({ outcome, note }) => [outcome, note])).toEqual(
        capture.pools[id].map((recorded) => [
          "reply" in recorded ? recorded.reply : "Cancelled",
          `${recorded.status} · ${recorded.ms} ms`,
        ]),
      )
    }
  })

  it("shows whose connection request two was handed, and what came of it", () => {
    expect(POOLS.map(({ second }) => second.map(({ value }) => value))).toEqual([
      ["Opened by request one", "0", HUNG],
      ["Opened by request two", "1", "Hello, request two."],
    ])
  })
})

describe("the figure of one answer", () => {
  const { worker } = capture.stream
  const at = (event: string) => worker.findIndex((candidate) => candidate.event === event)

  it("is a run that answered", () => {
    expect(capture.stream).toMatchObject({ status: 200, lastEvent: "RUN_FINISHED", errors: [] })
  })

  it("keeps the recorded order and times", () => {
    const firstText = worker.findIndex(({ text }) => text)
    const lastUse = worker.map(({ event }) => event).lastIndexOf("pool used")
    const order = [
      at("run started"),
      at("handler returned"),
      firstText,
      lastUse,
      at("run settled"),
      at("body finished"),
      at("pool closed"),
    ]
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(LIFETIME_STEPS.map(({ ms }) => ms)).toEqual(order.map((index) => worker[index]?.ms))
    expect(at("pool closed")).toBe(worker.length - 1)
  })

  it("opens where the handler has returned and nothing else is done", () => {
    const used = (from: number) =>
      worker.slice(from).filter(({ event }) => event === "pool used").length
    expect(LIFETIME_STEPS[OPENING_STEP]).toMatchObject({
      title: "The handler returns a Response",
      handler: "Returned",
      run: "Still going",
      body: "Still streaming",
      pool: `Open, used ${used(at("handler returned"))} more times`,
    })
  })

  it("says what is still open at every step", () => {
    expect(
      LIFETIME_STEPS.map(({ handler, run, body, pool }) => [
        handler,
        run,
        body,
        pool.replace(/used \d+ more times/, "still used"),
      ]),
    ).toEqual([
      ["Working", "Still going", "Not started", "Open, still used"],
      ["Returned", "Still going", "Still streaming", "Open, still used"],
      ["Returned", "Still going", "Still streaming", "Open, still used"],
      ["Returned", "Still going", "Still streaming", "Open, not used again"],
      ["Returned", "Settled", "Still streaming", "Open, not used again"],
      ["Returned", "Settled", "Finished", "Open, not used again"],
      ["Returned", "Settled", "Finished", "Closed"],
    ])
  })
})

describe("the post", () => {
  it("gives the cause and the timing the worker logged", () => {
    const cause = "Cannot perform I/O on behalf of a different request"
    expect(post).toContain(`\`${cause}\``)
    const cancelled = [...moduleScope, ...capture.moduleLater].filter(
      ({ status }) => status === 500,
    )
    expect(cancelled).toHaveLength(7)
    for (const { errors, error, ms } of cancelled) {
      expect(errors.join("\n")).toContain(cause)
      expect(error).toContain("code had hung")
      expect(ms).toBeGreaterThanOrEqual(5)
      expect(ms).toBeLessThanOrEqual(15)
    }
    // The version the August 2026 test names, in the edge targets design spec.
    expect(capture.versions.workerd).toBe("1.20260801.1")
  })

  it.each(["PoolScope", "PoolLifetime"])("uses %s once, inside a Figure", async (name) => {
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
  })

  it("says which of the later module-scope requests answered", () => {
    expect(capture.moduleLater.map(({ status }) => status)).toEqual([200, 500, 500, 200, 500, 500])
    // Requests five and eight, and only those, were handed connections they opened themselves.
    expect(capture.moduleLater.map(({ handedConnectionsOf }) => handedConnectionsOf)).toEqual([
      [5],
      [5],
      [5],
      [8],
      [8],
      [8],
    ])
    expect(post).toContain("Requests five and eight answered, and the other four were cancelled.")
    // Each of the two opened new connections, and the requests after it opened none.
    expect(capture.moduleLater.map(({ connectionsOpened }) => connectionsOpened)).toEqual([
      2, 0, 0, 2, 0, 0,
    ])
    expect(post).toContain("Requests five and eight opened new connections")
  })

  it("counts connections and uses as recorded", () => {
    expect(perRequest.map(({ connectionsOpened }) => connectionsOpened)).toEqual([5, 2, 2, 2])
    expect(post).toContain("opened five connections")
    expect(post).toContain("each later one opened two")
    expect(post).toContain(`the pool was used ${USES_AFTER_LAST_TEXT} more times as`)
  })

  it("describes the pool that closed too early as recorded", () => {
    const { early } = capture
    expect(early).toMatchObject({ status: 200, reply: "", lastEvent: "RUN_STARTED" })
    const reason = "Cannot use a pool after calling end on the pool"
    expect(early.errors.join("\n")).toContain(reason)
    expect(post).toContain(`\`${reason}\``)
    // The other order the post mentions: here the body ends before the run does.
    const order = early.worker.map(({ event }) => event)
    expect(order.indexOf("handler returned")).toBeLessThan(order.indexOf("pool closed"))
    expect(order.indexOf("body finished")).toBeLessThan(order.indexOf("run settled"))
  })

  it("shows the recorded change to the generated file", () => {
    const edit = capture.edits.module.find(({ to }) => to.includes("pool ??="))
    const block = codeBlock(".b4/build/stores.mjs (adapted)")
    expect(block).toContain(`\n${edit?.from.trim()}\n`)
    expect(block).toContain(`\n${edit?.to.trim()}\n`)
  })
})

describe("this workspace", () => {
  let app: string | undefined
  afterEach(() => {
    if (app) rmSync(app, { recursive: true, force: true })
  })

  it("still generates a pool per request from the post's config", () => {
    // Inside the web app's node_modules, so the app's imports find the workspace packages.
    app = mkdtempSync(join(webRoot, "node_modules/.b4-blog-edge-pool-"))
    mkdirSync(join(app, "src/app/chat"), { recursive: true })
    writeFileSync(join(app, "package.json"), JSON.stringify({ private: true, type: "module" }))
    writeFileSync(join(app, "b4.config.ts"), codeBlock("b4.config.ts"))
    writeFileSync(
      join(app, "src/app/chat/index.ts"),
      `import { agent } from "@b4run/sdk"
export default agent({ model: "gpt-5.4-mini", systemPrompt: "Answer questions." })
`,
    )
    const b4 = join(webRoot, "node_modules/@b4run/cli/bin/b4.js")
    for (const command of ["check", "build"])
      execFileSync(process.execPath, [b4, command], { cwd: app, stdio: "pipe" })
    // Each edit replaced one line of the generated file, so finding them all means
    // the pool is still opened in the request and closed by its `dispose`.
    const stores = readFileSync(join(app, ".b4/build/stores.mjs"), "utf8")
    for (const { from } of capture.edits.module) expect(stores.split(from)).toHaveLength(2)
  }, 120_000)
})
