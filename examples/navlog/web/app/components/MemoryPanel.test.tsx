// @vitest-environment jsdom
import { act, StrictMode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, type Mock, test, vi } from "vitest"

/**
 * The memory panel, in two halves.
 *
 * The pure `MemoryPanelView` is rendered with `renderToStaticMarkup` — it takes
 * props and nothing else, so every branch it has (empty, populated, busy,
 * outcome, failed read) is assertable without a DOM.
 *
 * The container is mounted over a fake agent in jsdom, because its wiring is
 * the part that can silently be wrong: the Store URLs and preconditions, the re-read after every decision, and the run-finished
 * subscription that is the only reason a memory proposed mid-run shows up
 * without a reload. `fetch` is stubbed rather than the proxy route, since the
 * URL is exactly what is under test here.
 *
 * The whole file runs in jsdom (a single `@vitest-environment` applies per
 * file); `renderToStaticMarkup` is indifferent to that.
 */
const mocks = vi.hoisted(() => ({
  agent: null as unknown as FakeAgent,
}))

vi.mock("@copilotkit/react-core/v2", () => ({
  useAgent: () => ({ agent: mocks.agent, isReady: true }),
}))

const { MemoryPanel, MemoryPanelView } = await import("./MemoryPanel")
const { DECISION_FAILURE_NOTICE, LOAD_FAILURE_NOTICE, OUTCOME_LIFETIME_MS } = await import(
  "../lib/use-memory-candidates"
)
type MemoryCandidate = import("../lib/memory-candidates").MemoryCandidate
type MemoryPanelViewProps = import("./MemoryPanel").MemoryPanelViewProps

const noop = () => {}

const CANDIDATE: MemoryCandidate = {
  status: "candidate",
  createdAt: "a",
  updatedAt: "b",
  id: "cand-1",
  content: "Prefers concise, cited reports.",
  namespace: "default",
  confidence: 0.8,
}

const SECOND: MemoryCandidate = {
  ...CANDIDATE,
  id: "cand-2",
  content: "Works in UTC.",
  namespace: "profile",
}

function render(props: Partial<Parameters<typeof MemoryPanelView>[0]> = {}): string {
  return renderToStaticMarkup(
    <MemoryPanelView
      candidates={[CANDIDATE]}
      onApprove={noop}
      onReject={noop}
      isBusy={false}
      outcome={null}
      loadFailure={null}
      {...props}
    />,
  )
}

/**
 * The visible text of a markup fragment.
 *
 * Collects the `<`-free runs after each `>` rather than stripping tags with a
 * `replace`, which is what CodeQL flags as
 * `js/incomplete-multi-character-sanitization`. Same approach as
 * `ThreadRail.test.tsx`.
 */
function visibleText(fragment: string): string {
  return Array.from(fragment.matchAll(/>([^<]*)/g), (match) => match[1] ?? "").join("")
}

/** How many `<button>`s carry the `disabled` attribute. */
function disabledButtonCount(markup: string): number {
  return markup.split('disabled=""').length - 1
}

describe("memory panel view", () => {
  test("offers both decisions, and names the destructive one after its effect", () => {
    const text = visibleText(render())
    // A delete is permanent,
    // and there is no undo. The footnote says so in words.
    expect(text).toContain("Approve")
    expect(text).toContain("Delete")
    expect(text).toContain("Deleting is permanent")
    expect(disabledButtonCount(render())).toBe(0)
  })

  test("disables both actions on every row while a decision is in flight", () => {
    const markup = render({ candidates: [CANDIDATE, SECOND], isBusy: true })
    // Four buttons, all disabled — including the untouched row's, because the
    // list is about to be re-read and a second click would act on a list
    // already known to be stale.
    expect(markup.split("<button").length - 1).toBe(4)
    expect(disabledButtonCount(markup)).toBe(4)
  })

  test("gives each row's buttons a name that says which candidate they act on", () => {
    // Three rows of identical "Approve"/"Delete" is three identical control
    // names to anyone navigating by control.
    const markup = render({ candidates: [CANDIDATE, SECOND] })
    expect(markup).toContain('aria-label="Approve: Prefers concise, cited reports."')
    expect(markup).toContain('aria-label="Delete permanently: Prefers concise, cited reports."')
    expect(markup).toContain('aria-label="Approve: Works in UTC."')
  })

  test("truncates a long candidate inside the accessible name", () => {
    const long = { ...CANDIDATE, content: "x".repeat(200) }
    const label = /aria-label="Approve: ([^"]*)"/.exec(render({ candidates: [long] }))?.[1] ?? ""
    // An accessible name is read out in full; a two-sentence memory would turn
    // "Approve" into a paragraph.
    expect(label.length).toBeLessThanOrEqual(60)
    expect(label.endsWith("…")).toBe(true)
  })

  test("announces the outcome through an always-present live region", () => {
    // The supersede message is the one outcome the panel must not swallow, and
    // for a screen-reader user a silent DOM swap swallows it. The region is
    // present in BOTH states (footnote and outcome) because readers announce
    // changes to an existing region far more reliably than an inserted one.
    expect(render()).toContain('role="status"')
    expect(render({ outcome: "Replaced 1 earlier memory." })).toContain('role="status"')
    expect(render({ candidates: [], outcome: "Replaced 1 earlier memory." })).toContain(
      'role="status"',
    )
  })

  test("the empty state keeps the live region but drops the approve/delete hint", () => {
    const html = render({ candidates: [] })
    expect(html).toContain('role="status"')
    expect(visibleText(html)).not.toContain("Deleting is permanent")
    expect(visibleText(render({ candidates: [], isBusy: true }))).toContain("Saving…")
    expect(visibleText(render({ candidates: [], loadFailure: LOAD_FAILURE_NOTICE }))).toContain(
      LOAD_FAILURE_NOTICE,
    )
  })

  test("the truncated metadata line carries its full text as a title", () => {
    expect(render()).toContain('title="default · confidence 0.8"')
  })

  test("marks the section busy and says so while a decision is in flight", () => {
    const markup = render({ isBusy: true })
    expect(markup).toContain('aria-busy="true"')
    expect(visibleText(markup)).toContain("Saving…")
    expect(visibleText(markup)).not.toContain("Deleting is permanent")
  })

  test("the outcome still wins over the busy text", () => {
    // A decision that reported something and is now re-reading: the report is
    // what the user needs, not "Saving…".
    const text = visibleText(render({ isBusy: true, outcome: "Replaced 1 earlier memory." }))
    expect(text).toContain("Replaced 1 earlier memory.")
    expect(text).not.toContain("Saving…")
  })

  test("shows the superseded outcome even after the last candidate is gone", () => {
    // The case that makes the outcome worth having: approving the only
    // candidate empties the list, so anchoring the message to the list would
    // swallow exactly the outcome the panel exists to surface.
    const text = visibleText(render({ candidates: [], outcome: "Replaced 1 earlier memory." }))
    expect(text).toContain("Replaced 1 earlier memory.")
  })

  test("the outcome replaces the footnote while it is showing", () => {
    const text = visibleText(render({ outcome: "Replaced 2 earlier memories." }))
    expect(text).toContain("Replaced 2 earlier memories.")
    expect(text).not.toContain("Deleting is permanent")
  })

  test("an ambiguous failure never claims the candidate is unchanged", () => {
    const text = visibleText(render({ outcome: DECISION_FAILURE_NOTICE }))
    expect(text).not.toContain("nothing changed")
  })

  test("a failed read is a quiet line, never an alert row", () => {
    const markup = render({ candidates: [], loadFailure: LOAD_FAILURE_NOTICE })
    expect(visibleText(markup)).toContain(LOAD_FAILURE_NOTICE)
    // A background read of a review queue failing is not a conversation
    // failure. `RunError` is the alert surface; this is not that — and
    // `AppShell.test.tsx` asserts the shell has no `[role="alert"]` in
    // states where a stray one here would break it.
    expect(markup).not.toContain('role="alert"')
  })
})

describe("memory panel (Memory mode)", () => {
  const view = (overrides: Partial<MemoryPanelViewProps> = {}) =>
    renderToStaticMarkup(
      <MemoryPanelView
        candidates={[]}
        onApprove={() => {}}
        onReject={() => {}}
        isBusy={false}
        outcome={null}
        loadFailure={null}
        {...overrides}
      />,
    )
  const candidate = (id: string) => ({
    ...CANDIDATE,
    id,
    content: `Fact ${id}`,
    namespace: "pilot",
    tags: ["aircraft"],
  })

  test("always renders the region with a 56px header, even when empty", () => {
    const html = view()
    expect(html).toContain('aria-label="Memory candidates"')
    expect(html).toContain("wb-header-row")
    expect(html).toContain("Nothing waiting for review.")
  })
  test("lists every candidate, with namespace and tags as metadata", () => {
    const html = view({ candidates: ["a", "b", "c", "d", "e"].map(candidate) })
    for (const id of ["a", "b", "c", "d", "e"]) expect(html).toContain(`Fact ${id}`)
    expect(html).toContain("pilot · aircraft")
    expect(html).not.toContain("more not shown")
  })
  test("the confidence joins the metadata line", () => {
    expect(view({ candidates: [CANDIDATE] })).toContain("default · confidence 0.8")
  })
  test("the close button appears only with onClose", () => {
    expect(view()).not.toContain('aria-label="Close memory"')
    expect(view({ onClose: () => {} })).toContain('aria-label="Close memory"')
  })
  test("the count sits in the heading", () => {
    expect(view({ candidates: [candidate("a"), candidate("b")] })).toMatch(
      /<h2[^>]*>Memory<span[^>]*>· 2<\/span>/,
    )
  })
})

interface FakeAgent {
  subscribe: (subscriber: { onRunFinishedEvent?: () => void }) => { unsubscribe: () => void }
}

/** The subscribers the fake agent is currently holding. */
let subscribers: { onRunFinishedEvent?: () => void }[]

let container: HTMLDivElement
let root: Root

function fetchMock(): Mock<(input: unknown, init?: RequestInit) => Promise<Response>> {
  return globalThis.fetch as unknown as Mock<
    (input: unknown, init?: RequestInit) => Promise<Response>
  >
}

/** A `fetch` that answers each call from a queue, repeating the last answer. */
function answering(...answers: (() => Response)[]) {
  let call = 0
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url === agentPath) return discovery()
      const answer = answers[Math.min(call, answers.length - 1)]
      call += 1
      return answer === undefined ? listing([])() : answer()
    }),
  )
}

const agentPath = "/api/b4/agents/%2Fnavlog%23agent"
const discovery = () =>
  Response.json(
    {
      capabilities: {
        "run.b4.store": {
          v: 1,
          managedMemory: true,
          approval: true,
          conditionalWrites: true,
          approvalVersion: 1,
          receiptRetentionMs: 60000,
        },
      },
    },
    { headers: { "x-navlog-review-scope": "session" } },
  )
const items = "/api/b4/store/items"
const item = (value: MemoryCandidate) => ({
  namespace: ["b4", "memory", value.namespace],
  key: value.id,
  created_at: value.createdAt,
  updated_at: value.updatedAt,
  value,
})
const listing = (candidates: readonly MemoryCandidate[]) => () =>
  Response.json({ items: candidates.map(item) })
const inspect =
  (card = CANDIDATE) =>
  () =>
    Response.json(item(card), { headers: { etag: '"version"' } })
const approved =
  (replace = false) =>
  () =>
    Response.json({
      item: item({ ...CANDIDATE, status: "active" }),
      action: replace ? "superseded" : "activated",
      superseded: replace ? [item({ ...CANDIDATE, id: "old", status: "superseded" })] : [],
      removed: [],
      replayed: false,
    })

/** Flushes the microtask queue so a resolved `fetch`'s `.then` chain has run. */
async function settle() {
  await act(async () => {
    for (let tick = 0; tick < 10; tick += 1) await Promise.resolve()
  })
}

function mount() {
  act(() => {
    root.render(<MemoryPanel />)
  })
}

/**
 * The panel under React's StrictMode, which is what the app ACTUALLY runs in.
 *
 * Next 16's App Router enables StrictMode by default and this app sets no
 * `reactStrictMode` key, so dev double-invokes every effect
 * (setup -> cleanup -> setup). Every other test in this file mounts without
 * it, which is why a latching mounted-flag passed all of them.
 */
function mountStrict() {
  act(() => {
    root.render(
      <StrictMode>
        <MemoryPanel />
      </StrictMode>,
    )
  })
}

function buttonNamed(label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll("button")].find(
    (button) => button.textContent === label,
  )
  if (found === undefined) throw new Error(`no button labelled ${label}`)
  return found
}

/** Every URL `fetch` was called with, in order. */
function urls(): string[] {
  return fetchMock().mock.calls.map((call) => String(call[0]))
}

describe("memory panel container", () => {
  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    sessionStorage.clear()
    subscribers = []
    mocks.agent = {
      subscribe: (subscriber) => {
        subscribers.push(subscriber)
        return {
          unsubscribe: () => {
            subscribers = subscribers.filter((entry) => entry !== subscriber)
          },
        }
      },
    }
    answering(listing([]))
    container = document.createElement("div")
    document.body.append(container)
    act(() => {
      root = createRoot(container)
    })
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    container.remove()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  test("reads the allowlisted candidates route on mount and renders what it gets", async () => {
    answering(listing([CANDIDATE]))
    mount()
    await settle()
    expect(urls()).toEqual([agentPath, `${items}/search`])
    expect(container.textContent).toContain("Prefers concise, cited reports.")
  })

  test("renders the empty state for the empty answer, which is the normal case", async () => {
    mount()
    await settle()
    expect(container.textContent).toContain("Nothing waiting for review.")
  })

  test("focuses the heading when Memory mode opens, and closes from the header", async () => {
    const onClose = vi.fn()
    act(() => {
      root.render(<MemoryPanel open onClose={onClose} />)
    })
    await settle()
    expect(document.activeElement?.tagName).toBe("H2")
    act(() => {
      ;(container.querySelector('[aria-label="Close memory"]') as HTMLElement).click()
    })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  test("does not take focus while closed", async () => {
    mount()
    await settle()
    expect(document.activeElement?.tagName).not.toBe("H2")
  })

  test("inspects before approving and refreshes only after a committed result", async () => {
    answering(listing([CANDIDATE]), inspect(), approved(), listing([]))
    mount()
    await settle()
    act(() => buttonNamed("Approve").click())
    await settle()
    expect(urls()).toEqual([
      agentPath,
      `${items}/search`,
      `${items}?namespace=b4&namespace=memory&namespace=default&key=cand-1`,
      `${items}/approve`,
      `${items}/search`,
    ])
    expect(JSON.parse(String(fetchMock().mock.calls[3]?.[1]?.body))).toEqual({
      namespace: ["b4", "memory", "default"],
      key: "cand-1",
      if_revision: '"version"',
    })
    expect(container.textContent).not.toContain(CANDIDATE.content)
  })

  test("a changed candidate is displayed before the reviewer makes a new decision", async () => {
    const changed = { ...CANDIDATE, content: "new proposal" }
    answering(
      listing([CANDIDATE]),
      inspect(changed),
      inspect(changed),
      () => new Response(null, { status: 204 }),
      listing([]),
    )
    mount()
    await settle()
    act(() => buttonNamed("Approve").click())
    await settle()
    expect(urls()).toHaveLength(3)
    expect(container.textContent).toContain("new proposal")
    expect(container.textContent).toMatch(/changed/i)
    act(() => buttonNamed("Delete").click())
    await settle()
    expect(fetchMock().mock.calls[4]?.[1]?.method).toBe("DELETE")
    expect(container.textContent).not.toContain(changed.content)
  })

  test("recovers a pending approval before listing on reload, even when the candidate is gone", async () => {
    const canonical = { ...CANDIDATE, id: "survivor", status: "active" as const }
    answering(
      listing([CANDIDATE]),
      inspect(),
      () => new Response(null, { status: 502 }),
      () =>
        Response.json({
          action: "deduped",
          replayed: true,
          item: item(canonical),
          removed: [{ namespace: ["b4", "memory", "default"], key: "cand-1" }],
          superseded: [],
        }),
      inspect(canonical),
      listing([]),
    )
    mount()
    await settle()
    act(() => buttonNamed("Approve").click())
    await settle()
    expect(buttonNamed("Retry approval")).toBeTruthy()
    expect(buttonNamed("Delete").disabled).toBe(true)
    const pendingRequest = fetchMock().mock.calls[3]
    act(() => {
      root.render(null)
    })
    mountStrict()
    await settle()
    const requests = fetchMock().mock.calls.filter(([url]) => url === `${items}/approve`)
    expect(requests).toEqual([pendingRequest, pendingRequest])
    expect(urls().at(-2)).toContain("key=survivor")
    expect(container.textContent).toContain("Already remembered")
    expect(sessionStorage.length).toBe(0)
  })

  test("no Store capability means no review calls", async () => {
    fetchMock().mockResolvedValueOnce(Response.json({ capabilities: {} }))
    mount()
    await settle()
    expect(urls()).toEqual([agentPath])
    expect(container.textContent).toContain("unavailable")
  })

  test("visitors without a reviewer scope see the shared queue but cannot decide it", async () => {
    const visitor = discovery()
    visitor.headers.delete("x-navlog-review-scope")
    fetchMock()
      .mockResolvedValueOnce(visitor)
      .mockResolvedValueOnce(listing([CANDIDATE])())
    mount()
    await settle()
    act(() => buttonNamed("Delete").click())
    await settle()
    expect(container.textContent).toContain("reserved for the demo owner")
    expect(urls()).toEqual([agentPath, `${items}/search`])
  })

  test("surfaces a supersede rather than swallowing it", async () => {
    answering(listing([CANDIDATE]), inspect(), approved(true), listing([]))
    mount()
    await settle()
    act(() => {
      buttonNamed("Approve").click()
    })
    await settle()
    // The list is empty now — the message survives it, which is the whole
    // point of it not being anchored to a row.
    expect(container.textContent).toContain("Replaced 1 earlier memory.")
  })

  test("the outcome line expires rather than sitting in the rail forever", async () => {
    vi.useFakeTimers()
    answering(listing([CANDIDATE]), inspect(), approved(true), listing([]))
    mount()
    await settle()
    act(() => {
      buttonNamed("Approve").click()
    })
    await settle()
    expect(container.textContent).toContain("Replaced 1 earlier memory.")
    act(() => {
      vi.advanceTimersByTime(OUTCOME_LIFETIME_MS)
    })
    expect(container.textContent).not.toContain("Replaced 1 earlier memory.")
  })

  test("deleting sends a conditional Store DELETE and consumes an empty 204", async () => {
    answering(
      listing([CANDIDATE]),
      inspect(),
      () => new Response(null, { status: 204 }),
      listing([]),
    )
    mount()
    await settle()
    act(() => {
      buttonNamed("Delete").click()
    })
    await settle()
    expect(urls()[3]).toBe(items)
    const init = fetchMock().mock.calls[3]?.[1]
    expect(init?.method).toBe("DELETE")
    expect(new Headers(init?.headers).get("if-match")).toBe('"version"')
    expect(JSON.parse(String(init?.body))).toEqual({
      namespace: ["b4", "memory", "default"],
      key: "cand-1",
    })
    expect(container.textContent).not.toContain(DECISION_FAILURE_NOTICE)
    expect(container.textContent).not.toContain("Prefers concise, cited reports.")
  })

  test("a failed decision leaves the candidate on screen and says so", async () => {
    answering(listing([CANDIDATE]), () => new Response(null, { status: 500 }), listing([CANDIDATE]))
    mount()
    await settle()
    act(() => {
      buttonNamed("Approve").click()
    })
    await settle()
    expect(container.textContent).toContain(DECISION_FAILURE_NOTICE)
    expect(container.textContent).toContain("Prefers concise, cited reports.")
  })

  test("an owner-only refusal shows the proxy's own message, not a generic failure", async () => {
    // The deployed demo reserves approval for its owner; a visitor clicking
    // Approve should learn why nothing happened, not that something broke.
    const message = "Approving memories is reserved for the demo owner."
    answering(
      listing([CANDIDATE]),
      () => Response.json({ error: "owner_only", message }, { status: 403 }),
      listing([CANDIDATE]),
    )
    mount()
    await settle()
    act(() => {
      buttonNamed("Approve").click()
    })
    await settle()
    expect(container.textContent).toContain(message)
    expect(container.textContent).not.toContain(DECISION_FAILURE_NOTICE)
  })

  test("re-reads when a run finishes, so a memory proposed mid-run appears", async () => {
    // The behavior the old component had and the reason it subscribed at all:
    // `remember()` writes during the run, and nothing else would ask again
    // until the page reloaded.
    answering(listing([]), listing([CANDIDATE]))
    mount()
    await settle()
    expect(container.textContent).not.toContain("Prefers concise, cited reports.")
    act(() => {
      for (const subscriber of subscribers) subscriber.onRunFinishedEvent?.()
    })
    await settle()
    expect(container.textContent).toContain("Prefers concise, cited reports.")
  })

  test("unsubscribes on unmount", async () => {
    mount()
    await settle()
    expect(subscribers).toHaveLength(1)
    act(() => {
      root.unmount()
    })
    expect(subscribers).toHaveLength(0)
    // The afterEach unmount is now a second one; give it a live root.
    act(() => {
      root = createRoot(container)
    })
  })

  test("renders a candidate under StrictMode, which is what dev actually runs", async () => {
    // MUTATION EVIDENCE: this test is red against an `isMountedRef` whose only
    // write is `= false` in a cleanup. StrictMode's second setup finds it
    // already latched, so every `isCurrent()` is false and the panel paints
    // NOTHING — candidates fetched, rail empty, and `isBusy` stuck on after
    // the first decision. Invisible to every other test in this file.
    answering(listing([CANDIDATE]))
    mountStrict()
    await settle()
    expect(container.textContent).toContain("Prefers concise, cited reports.")
  })

  test("stays silent about the proxy's 502, which the connect screen owns", async () => {
    // `AppShell`'s probe reads this same route and is about to replace the
    // whole shell with `ConnectScreen`. A second "couldn't load" line in the
    // rail for the same fact is a competing error surface.
    answering(() => new Response(null, { status: 502 }))
    mount()
    await settle()
    expect(container.textContent).not.toContain(LOAD_FAILURE_NOTICE)
  })

  test("a read that fails for any other reason is one quiet line", async () => {
    answering(() => new Response(null, { status: 500 }))
    mount()
    await settle()
    expect(container.textContent).toContain(LOAD_FAILURE_NOTICE)
    expect(container.querySelector('[role="alert"]')).toBeNull()
  })

  test("an answer that lands after a newer read started does not paint", async () => {
    // The shape of a slow first read overtaken by the re-read a decision
    // fires — that one owns no abort signal, so the ticket is what makes the
    // stale answer harmless.
    let releaseFirst!: (response: Response) => void
    let call = 0
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url === agentPath) return discovery()
        call += 1
        if (call === 1) return new Promise<Response>((resolve) => (releaseFirst = resolve))
        return listing([])()
      }),
    )
    mount()
    await settle()
    // The run-finished re-read starts (and finishes) while the first is held.
    act(() => {
      for (const subscriber of subscribers) subscriber.onRunFinishedEvent?.()
    })
    await settle()
    act(() => {
      releaseFirst(listing([CANDIDATE])())
    })
    await settle()
    expect(container.textContent).not.toContain("Prefers concise, cited reports.")
  })
})

/**
 * NOT covered here, and worth stating rather than implying:
 *
 * - the proxy route itself. Which paths are legal is `proxy-allowlist.test.ts`,
 *   and what the B4.run server does with an approve is `@b4run/memory`'s.
 * - the real `AgentSubscriber` contract. The fake agent's `subscribe` accepts
 *   an `onRunFinishedEvent` because `@ag-ui/client@0.0.59` defines one; that
 *   the installed client actually calls it is a typecheck-and-live-run fact,
 *   not something these tests observe.
 * - anything visual. How the panel sits over the map column is a browser
 *   question for the harness, not for jsdom.
 * - `AppShell` mounting the panel. `AppShell.test.tsx` renders it incidentally
 *   against an empty-candidates stub, which proves the panel does not break
 *   the shell, not that the layout places it well.
 */
