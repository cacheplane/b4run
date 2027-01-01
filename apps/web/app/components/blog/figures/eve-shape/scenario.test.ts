import { readFileSync } from "node:fs"
import { join } from "node:path"
import { compile } from "@mdx-js/mdx"
import matter from "gray-matter"
import { describe, expect, it } from "vitest"
import { webContentRoot } from "../../../../../lib/content-root"
import capture from "./capture.json"
import {
  APPROVAL,
  CONVERSATION,
  OPENING_APPROVAL,
  OPENING_CONVERSATION,
  type RestartMoment,
} from "./scenario"
import shown from "./shown.json"
import { toShown } from "./to-shown"

interface MdxNode {
  readonly name?: string | null
  readonly children?: readonly MdxNode[]
}

// The recording needs real server processes, so nothing is replayed here:
// capture.mts is the replay, and these tests hold the figures and post to it.
const { conversation, approval, midTool } = capture
const withoutPrompt = (messages: readonly { readonly role: string }[] = []) =>
  messages.filter(({ role }) => role !== "developer")
const momentOf = (moments: readonly RestartMoment[], id: string) => {
  const moment = moments.find((candidate) => candidate.id === id)
  if (!moment) throw new Error(`no moment ${id}`)
  return moment
}

describe("the recording", () => {
  it("is of one version of the packages", () => {
    expect(new Set(Object.values(capture.packages))).toEqual(new Set(["0.15.19"]))
  })

  it("reaches the figures as the part of it they show", () => {
    expect(shown).toEqual(JSON.parse(JSON.stringify(toShown(capture))))
  })

  it("is of processes that were really gone in between", () => {
    for (const { refusesConnections } of [conversation.stopped, approval.killed])
      expect(refusesConnections).toBe(true)
    expect(conversation.stopped.exit).toEqual({ code: 0, signal: null })
    expect(approval.killed.exit).toEqual({ code: null, signal: "SIGKILL" })
    expect(conversation.restored.pid).not.toBe(conversation.first.pid)
    expect(approval.restored.pid).not.toBe(approval.asked.pid)
  })
})

describe("the stopped conversation", () => {
  it("keeps the thread on disk while nothing runs, and gives it to the next process", () => {
    expect(conversation.stopped.store).toEqual(conversation.first.store)
    expect(conversation.stopped.store.messages).toEqual(conversation.first.messages)
    expect(conversation.restored.messages).toEqual(conversation.first.messages)
  })

  it("sends the model every saved message, then the new one", () => {
    const [request, ...others] = conversation.second.sentToModel
    expect(others).toEqual([])
    expect(withoutPrompt(request)).toEqual([
      ...conversation.stopped.store.messages,
      { role: "user", content: "Will it be here by Friday?" },
    ])
    expect(momentOf(CONVERSATION, "continued").server[1]?.text).toBe(
      `${conversation.stopped.store.messages.length} saved messages, then the new one`,
    )
  })

  it("is gone when the store is", () => {
    const { thread, next } = conversation.withoutStore
    expect([thread.status, next.status, next.sentToModel]).toEqual([404, 404, []])
  })

  it("shows four moments and opens on the last", () => {
    expect(CONVERSATION.map(({ id }) => id)).toEqual([
      "answered",
      "stopped",
      "restarted",
      "continued",
    ])
    expect(CONVERSATION[OPENING_CONVERSATION]?.id).toBe("continued")
    expect(CONVERSATION.map(({ disk }) => disk.length)).toEqual([4, 4, 4, 6])
  })
})

describe("the waiting approval", () => {
  it("is the same question before and after the restart", () => {
    expect(approval.asked.run).toBe("interrupted")
    expect(approval.killed.store).toEqual(approval.asked.store)
    expect(approval.restored.pending).toEqual(approval.parked.pending)
    expect(approval.restored.pending?.[0]?.data.payload.allowedDecisions).toEqual(["once", "deny"])
  })

  it("runs the tool once, in the new process, after the decision", () => {
    for (const { refunds } of [approval.asked, approval.killed, approval.restored])
      expect(refunds).toEqual([])
    expect(approval.answered).toMatchObject({ pid: approval.restored.pid, run: "success" })
    const once = [`1042 by process ${approval.restored.pid}`]
    expect(approval.answered.refunds).toEqual(once)
    expect(approval.again).toMatchObject({ error: "no_such_interrupt", refunds: once })
    expect(approval.settled).toMatchObject({ pending: [], thread: "idle" })
  })

  it("shows five moments and opens on the resumed run", () => {
    expect(APPROVAL.map(({ id }) => id)).toEqual([
      "asked",
      "killed",
      "restarted",
      "approved",
      "repeated",
    ])
    expect(APPROVAL[OPENING_APPROVAL]?.id).toBe("approved")
    expect(momentOf(APPROVAL, "approved").disk.map(({ note }) => note)).toEqual([
      "answered",
      "1 line",
    ])
  })
})

describe("a process that ends while the tool runs", () => {
  it("loses the run when killed, and does not call the tool again", () => {
    const { restored, next, newThread, refunds } = midTool.killed
    expect(restored.run).toEqual({
      status: "error",
      reason: "execution_lost",
      effectsUncertain: true,
    })
    expect(refunds).toHaveLength(1)
    expect([next.status, newThread.status]).toEqual([422, 200])
  })

  it("lets the tool finish when stopped", () => {
    const { ended, restored, refunds } = midTool.stopped
    expect(ended.sent).toBe("SIGTERM")
    expect(restored.run).toMatchObject({ status: "success", effectsUncertain: false })
    expect(refunds).toHaveLength(1)
    expect(capture.slowRefund).toContain("setTimeout(resolve, 5000)")
  })
})

describe("the post", () => {
  const post = readFileSync(
    join(webContentRoot(), "blog/2026-06-18-eve-validates-the-shape.mdx"),
    "utf8",
  )

  it.each(["ConversationRestart", "ApprovalRestart"])(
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

  it.each(Object.entries(capture.app))("prints %s as the recording ran it", (path, source) => {
    expect(post).toContain(`\`\`\`ts title="${path}"\n${source}\`\`\``)
  })

  it("asks what the recording asked", () => {
    for (const { request } of [conversation.first, conversation.second, approval.asked])
      expect(post).toContain(`say "${request.body.input.messages[0]?.content}"`)
  })

  it("names the version, and quotes the outcomes as recorded", () => {
    const { killed } = midTool
    for (const words of [
      `**B4.run ${capture.packages["@b4run/cli"]}**`,
      `\`${approval.asked.run}\``,
      `\`${approval.again.error}\``,
      `\`${killed.restored.run?.reason}\``,
      `\`effectsUncertain: ${killed.restored.run?.effectsUncertain}\``,
      `\`${killed.next.status}\``,
      `\`${conversation.withoutStore.thread.status}\``,
      `\`${midTool.stopped.ended.sent}\``,
      "loaded the four saved messages",
    ])
      expect(post).toContain(words)
    expect(conversation.stopped.store.messages).toHaveLength(4)
  })
})
