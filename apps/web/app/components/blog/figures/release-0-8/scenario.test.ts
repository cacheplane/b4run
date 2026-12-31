import { readFileSync } from "node:fs"
import { join } from "node:path"
import { compile } from "@mdx-js/mdx"
import matter from "gray-matter"
import { describe, expect, it } from "vitest"
import { webContentRoot } from "../../../../../lib/content-root"
import capture from "./capture.json"
import { CALLS, OPENING_CALL, PROBE } from "./scenario"
import shown from "./shown.json"

interface MdxNode {
  readonly name?: string | null
  readonly children?: readonly MdxNode[]
}
const recorded = (id: string) => {
  const call = capture.calls.find((candidate) => candidate.id === id)
  if (!call) throw new Error(`no recorded call ${id}`)
  return call
}
const call = (id: string) => {
  const found = CALLS.find((candidate) => candidate.id === id)
  if (!found) throw new Error(`no call ${id}`)
  return found
}
const outputOf = (run: "host" | "sandbox" | "sandboxDefaultNetwork"): string[] => {
  const result = capture.probe[run].approved.toolResults.find(({ name }) => name === "runBash")
  return JSON.parse(result?.content ?? "{}")
    .stdout.trimEnd()
    .split("\n")
}

describe("the recording", () => {
  it("is of the published 0.8.28 packages", () => {
    expect(Object.keys(capture.packages)).toHaveLength(5)
    expect(new Set(Object.values(capture.packages))).toEqual(new Set(["0.8.28"]))
  })

  it("reaches the figures as the part of it they show", () => {
    expect(shown.calls).toEqual(capture.calls)
    expect(shown.probe.command).toBe(capture.probe.command)
    expect(JSON.parse(shown.probe.host).stdout.trimEnd().split("\n")).toEqual(outputOf("host"))
    expect(JSON.parse(shown.probe.sandbox).stdout.trimEnd().split("\n")).toEqual(
      outputOf("sandbox"),
    )
  })
})

describe("four calls to one route", () => {
  it("opens on the refund that waits", () => {
    expect(OPENING_CALL).toBe("refund")
    expect(CALLS.map(({ label, outcome }) => [label, outcome])).toEqual([
      ["lookupOrder", "ran"],
      ["deleteAccount", "hidden"],
      ["issueRefund, $40", "paused"],
      ["issueRefund, $900", "refused"],
    ])
  })

  it("never offers deleteAccount, in any request, and does not run it when it is called", () => {
    for (const { offered } of capture.calls) {
      for (const names of offered) expect(names).toEqual(["issueRefund", "lookupOrder"])
    }
    expect(recorded("delete").ran).toEqual([])
    expect(call("delete").result).toBe(
      'Error: Tool "deleteAccount" not found. Please fix your mistakes.',
    )
  })

  it("asks about the small refund, and runs it only once approved", () => {
    const { ran, interrupts, toolResults, approved } = recorded("refund")
    expect([ran, toolResults]).toEqual([[], []])
    expect(interrupts).toHaveLength(1)
    expect(call("refund").gates[1]?.note).toContain(interrupts[0]?.detail.argsPreview)
    expect(call("refund").result).toBeUndefined()
    expect(approved?.ran).toEqual([{ tool: "issueRefund", inAppProcess: true }])
    expect(call("refund").approvedResult).toBe("Refunded $40 for order 1042")
  })

  it("refuses the large refund without asking or running it", () => {
    const { ran, interrupts } = recorded("large-refund")
    expect([ran, interrupts]).toEqual([[], []])
    expect(call("large-refund").result).toBe("Refunds over $200 go to a supervisor. Not issued.")
  })

  it("runs the lookup in the app's own process", () => {
    expect(recorded("lookup").ran).toEqual([{ tool: "lookupOrder", inAppProcess: true }])
    expect(call("lookup").result).toBe("Order 1042: delivered, $40")
  })
})

describe("one approved command, in two places", () => {
  it("shows each line it printed", () => {
    expect(PROBE.command).toBe(capture.probe.command)
    expect(PROBE.panes.map(({ rows }) => rows.map(({ output }) => output))).toEqual([
      outputOf("host"),
      outputOf("sandbox"),
    ])
    expect(outputOf("host").slice(1)).toEqual(["written", "200"])
    expect(outputOf("sandbox")).toEqual([
      "1000",
      "touch: cannot touch '../notes.txt': Read-only file system",
      "EAI_AGAIN",
    ])
  })

  it("ran after the same approval, and says what the machine agrees with", () => {
    const { host, sandbox, app } = capture.probe
    expect(host.paused.interrupts).toEqual(sandbox.paused.interrupts)
    expect(host.paused.interrupts).toHaveLength(1)
    // The app's own user, and a file that is really there.
    expect(outputOf("host")[0]).toBe(String(app.uid))
    expect([host.fileBesideWorkspace, sandbox.fileBesideWorkspace]).toEqual([true, false])
    expect(sandbox.container).toMatchObject({
      user: "1000:1000",
      network: "none",
      readOnlyRoot: true,
      capDrop: ["ALL"],
    })
  })
})

describe("the post", () => {
  const post = readFileSync(
    join(webContentRoot(), "blog/2026-08-09-b4-0-8-framework-around-the-agent.mdx"),
    "utf8",
  )

  it.each(["CallGates", "ApprovedCommand"])("uses %s once, inside a Figure", async (name) => {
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

  it("shows the route and the sandbox config that were recorded", () => {
    expect(post).toContain(capture.sources.route)
    expect(post).toContain(capture.sources.sandbox)
  })

  it("quotes what was recorded", () => {
    for (const words of [
      call("large-refund").result,
      outputOf("sandbox")[2],
      `\`${capture.always.asked.interrupts[0]?.detail.suggestedPattern}\``,
    ]) {
      expect(post).toContain(words)
    }
  })

  it("is right that approve alone asks, and that a constraint replaces it", () => {
    expect(capture.approveOnly.interrupts).toHaveLength(1)
    expect(capture.approveOnly.ran).toEqual([])
    expect(capture.both.interrupts).toEqual([])
    expect(capture.both.ran).toEqual([{ tool: "issueRefund", inAppProcess: true }])
  })

  it("is right about Always, authored tools, and the default network", () => {
    const { asked, answered } = capture.always
    expect(asked.interrupts).toHaveLength(1)
    expect(answered.interrupts).toEqual([])
    expect(answered.toolResults).toHaveLength(2)
    expect(capture.probe.sandbox.approved.ran).toEqual([
      { tool: "lookupOrder", inAppProcess: true },
    ])
    expect(capture.probe.sandboxDefaultNetwork.container?.network).toBe("bridge")
    expect(outputOf("sandboxDefaultNetwork")[2]).toBe("200")
    expect(capture.probe.sandbox.container.tmpfs).toHaveProperty("/tmp")
  })
})
