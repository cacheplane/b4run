/*
 * Draws recorded AG-UI events in CopilotKit's own <CopilotChat>, in jsdom, with
 * B4.run's slots and then with each slot left out, and prints what the chat drew.
 *
 *   node render-chat.mts < input.json
 *
 * A process of its own, run by Node itself: it replaces the globals with a
 * browser's, and CopilotKit's entry imports a stylesheet, which only the hook
 * below lets Node load. capture.mts and scenario.test.ts both start it. Given a
 * folder, it uses the packages installed there, to try another CopilotKit.
 */
import { readFileSync } from "node:fs"
import { createRequire, registerHooks } from "node:module"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

interface Input {
  readonly question: string
  readonly events: readonly Readonly<Record<string, unknown>>[]
}
interface Message {
  readonly role: string
  readonly content?: unknown
  readonly toolCalls?: readonly { readonly function: { readonly name: string } }[]
}

registerHooks({
  load: (url, context, next) =>
    url.endsWith(".css")
      ? { format: "module", source: "", shortCircuit: true }
      : next(url, context),
})

const root =
  process.argv[2] ?? fileURLToPath(new URL("../../../../../../../packages/ag-ui", import.meta.url))
const kit = process.argv[2] ? join(root, "node_modules/@b4run/ag-ui") : root
const require = createRequire(join(root, "package.json"))
const load = (path: string) => import(pathToFileURL(path).href)
const copilotkitFolder = dirname(require.resolve("@copilotkit/react-core/package.json"))

const { JSDOM } = require("jsdom")
const { window } = new JSDOM("<!doctype html><body></body>", {
  url: "http://localhost/",
  pretendToBeVisual: true,
})
for (const key of Object.getOwnPropertyNames(window)) {
  if (!(key in globalThis)) Object.assign(globalThis, { [key]: window[key] })
}
const define = (key: string, value: unknown) =>
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
define("window", window)
for (const key of ["navigator", "Event", "CustomEvent", "EventTarget"]) define(key, window[key])
// What the chat measures and jsdom leaves out.
class NoResize {
  observe() {}
  unobserve() {}
  disconnect() {}
}
define("ResizeObserver", NoResize)
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
define("matchMedia", window.matchMedia)
window.Element.prototype.scrollTo = () => {}
define("IS_REACT_ACT_ENVIRONMENT", true)

// One copy of React and of CopilotKit: the one the kit itself imports.
const React = require("react")
const { createRoot } = require("react-dom/client")
const copilotkit = await load(join(copilotkitFolder, "dist/v2/index.mjs"))
const b4 = await load(join(kit, "dist/react/copilotkit/index.js"))
const { AbstractAgent } = await load(join(dirname(require.resolve("@ag-ui/client")), "index.mjs"))
const { from } = require("rxjs")

const { question, events } = JSON.parse(readFileSync(0, "utf8")) as Input
const h = React.createElement
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))

/** Answers a run with the recorded events, under the ids the chat chose. */
let lastRun: { readonly messages: readonly Message[] } | undefined
class Replay extends AbstractAgent {
  declare readonly messages: readonly Message[]

  run(input: { readonly runId: string; readonly threadId: string }) {
    lastRun = this
    return from(
      events.map((event) =>
        "runId" in event ? { ...event, runId: input.runId, threadId: input.threadId } : event,
      ),
    )
  }
}

/** The chat as the post wires it, with one slot left out when `without` names it. */
function B4Chat({ without }: { readonly without?: string }) {
  const { messageView } = b4.useB4ChatSlots()
  const kept = Object.fromEntries(Object.entries(messageView).filter(([slot]) => slot !== without))
  return h(copilotkit.CopilotChat, { threadId: "recorded", messageView: kept })
}
/** CopilotKit's default tool card. Its effect runs after the chat's own, so it wins. */
function WithToolCards({ children }: { readonly children: unknown }) {
  copilotkit.useDefaultRenderTool()
  return children
}
// A fixed clock: the replay takes no time, so the chat shows none.
const activity = (chat: unknown) => h(b4.B4Activity, { now: () => 0 }, chat)
const CHATS: Readonly<Record<string, unknown>> = {
  stock: h(copilotkit.CopilotChat, { threadId: "recorded" }),
  stockWithToolCards: h(WithToolCards, null, h(copilotkit.CopilotChat, { threadId: "recorded" })),
  all: activity(h(B4Chat)),
  transformMessages: activity(h(B4Chat, { without: "transformMessages" })),
  assistantMessage: activity(h(B4Chat, { without: "assistantMessage" })),
  reasoningMessage: activity(h(B4Chat, { without: "reasoningMessage" })),
  allWithToolCards: h(WithToolCards, null, activity(h(B4Chat))),
  assistantMessageWithToolCards: h(
    WithToolCards,
    null,
    activity(h(B4Chat, { without: "assistantMessage" })),
  ),
}

const text = (node: Element | null | undefined) => node?.textContent ?? ""
/** One row of the message list, as text. */
function rowOf(row: Element) {
  const block = row.querySelector(".b4-turn")
  const cards = [...row.querySelectorAll('[data-testid="copilot-tool-render-name"]')]
  const kind = row.getAttribute("data-testid")
  // A reasoning row has no test id. It is closed, so a person sees only its header.
  if (kind === null) return { kind: "reasoning", text: text(row.querySelector("button")) }
  if (kind === "copilot-user-message") return { kind: "question", text: text(row) }
  return {
    kind: "assistant",
    text: block || cards.length > 0 ? "" : text(row),
    cards: cards.map(text),
    ...(block
      ? {
          block: {
            summary: text(block.querySelector(".b4-turn__text")),
            meta: text(block.querySelector(".b4-turn__time")),
            steps: [...block.querySelectorAll(".b4-turn__steps > li")].map(text),
          },
        }
      : {}),
    copyButton: row.querySelector('[data-testid="copilot-copy-button"]') !== null,
  }
}

async function draw(chat: unknown) {
  const container = window.document.createElement("div")
  window.document.body.replaceChildren(container)
  const view = createRoot(container)
  await React.act(async () => {
    view.render(
      h(
        copilotkit.CopilotKit,
        { agents__unsafe_dev_only: { default: new Replay() }, enableInspector: false },
        chat,
      ),
    )
    await pause(50)
  })
  // Ask as a person does: type, then press send.
  const box = container.querySelector("textarea")
  const value = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")
  await React.act(async () => {
    value?.set?.call(box, question)
    box.dispatchEvent(new window.Event("input", { bubbles: true }))
  })
  await React.act(async () => {
    container.querySelector('[data-testid="copilot-send-button"]').click()
    await pause(200)
  })
  await React.act(async () => {
    for (const summary of container.querySelectorAll(".b4-turn__summary")) summary.click()
  })
  const list = container.querySelector('[data-testid="copilot-message-list"]')
  const rows = [...list.querySelectorAll("[data-message-id]")].filter(
    (row) => !row.parentElement.closest("[data-message-id]"),
  )
  const drawn = rows.map(rowOf)
  await React.act(async () => view.unmount())
  return drawn
}

const version = (name: string) =>
  JSON.parse(readFileSync(join(name, "package.json"), "utf8")).version as string
const chats: Record<string, unknown> = {}
for (const [name, chat] of Object.entries(CHATS)) chats[name] = await draw(chat)
const messages = lastRun?.messages ?? []
const outline = (list: readonly Message[]) =>
  list.map(({ role, toolCalls }) => ({
    role,
    calls: (toolCalls ?? []).map((call) => call.function.name),
  }))
process.stdout.write(
  JSON.stringify({
    copilotkit: version(copilotkitFolder),
    messages: outline(messages),
    merged: outline(b4.mergeTurnMessages([...messages])),
    chats,
  }),
  () => process.exit(0),
)
