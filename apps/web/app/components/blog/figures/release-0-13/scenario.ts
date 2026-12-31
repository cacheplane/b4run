import recording from "./shown.json"

/*
 * Everything the 0.13 post's figures say. The figures' own words are written here;
 * images, limits, statuses, digests and answers are read from shown.json, the part of
 * capture.json these figures show. capture.mts records both from the published packages,
 * with real servers and containers. Do not retype a recorded value here.
 */

export interface Fact {
  readonly name: string
  readonly value: string
}

/** How a result looks. None is an ordinary one, still open. */
export type Tone = "ok" | "danger" | "highlight"

const { threads, always, handover } = recording

const megabytes = (memoryMb: number) => `${memoryMb} MB`

// --- Figure 1 --------------------------------------------------------------

interface Target {
  readonly image: string
  readonly memoryMb: number
}

const targetFacts = (target: Target | undefined): readonly Fact[] => [
  { name: "image", value: target?.image ?? "none" },
  { name: "memory", value: target ? megabytes(target.memoryMb) : "none" },
]

interface AdmittedThread {
  readonly container: Target & { readonly network: string }
  readonly record: {
    readonly permissions: { readonly allow: { readonly bash: readonly string[] } }
  }
}

const threadFacts = ({ container, record }: AdmittedThread): readonly Fact[] => [
  ...targetFacts(container),
  { name: "network", value: container.network },
  { name: "allowed", value: record.permissions.allow.bash.join(", ") },
]

const describe = ({ image, memoryMb }: Target) => `${image} with ${megabytes(memoryMb)}`

const { targets, changedTargets } = threads

export const THREAD_CASES = [
  {
    id: "small",
    label: "small",
    target: targetFacts(targets.small),
    tone: "ok",
    row: "Runs in its own sandbox",
    thread: threadFacts(threads.small),
    note: `The thread names small, so it runs ${describe(threads.small.container)}.`,
  },
  {
    id: "large",
    label: "large",
    target: targetFacts(targets.large),
    tone: "ok",
    row: "Runs in its own sandbox",
    thread: threadFacts(threads.large),
    note: `The thread names large, so it runs ${describe(threads.large.container)}.`,
  },
  {
    id: "unknown",
    label: "medium",
    target: targetFacts(undefined),
    tone: "danger",
    row: `First run fails: ${threads.unknown.status} from runs/wait`,
    thread: [
      { name: "record", value: "none" },
      { name: "error", value: threads.unknown.message },
    ],
    note: "No target is called medium, so the resolver throws and no sandbox is made.",
  },
  {
    id: "changed",
    label: "small, table edited later",
    target: targetFacts(changedTargets.small),
    tone: "highlight",
    row: "Keeps the sandbox it was given",
    thread: threadFacts(threads.smallLater),
    note: `small now means ${describe(changedTargets.small)}. This thread still runs ${describe(threads.smallLater.container)}. A new thread naming small gets ${describe(threads.newSmall.container)}.`,
  },
] as const satisfies readonly {
  readonly id: string
  readonly label: string
  readonly target: readonly Fact[]
  readonly tone: Tone
  readonly row: string
  readonly thread: readonly Fact[]
  readonly note: string
}[]

export type ThreadCaseId = (typeof THREAD_CASES)[number]["id"]

export const OPENING_CASE: ThreadCaseId = "changed"

export const THREADS_COPY = {
  question: "Which target does the thread name?",
  target: "What the targets table says",
  thread: "What the thread runs in",
} as const

// --- Figure 2 --------------------------------------------------------------

interface RecordedCall {
  readonly asked: readonly unknown[]
  readonly answers: readonly unknown[]
}

export interface AlwaysCall {
  readonly thread: string
  readonly row: string
  readonly tone?: Tone
}

const asked = ({ asked: requests }: RecordedCall) => requests.length > 0

const { command } = always.before

function callsOf(side: {
  readonly firstCall: RecordedCall
  readonly otherThread: RecordedCall
}): readonly AlwaysCall[] {
  return [
    {
      thread: "Thread A",
      row: asked(side.firstCall) ? "Asks. The reviewer answers Always." : "Runs without asking.",
    },
    {
      thread: "Thread B, afterwards",
      ...(asked(side.otherThread)
        ? { row: "Asks the reviewer again.", tone: "ok" as const }
        : { row: "Runs without asking.", tone: "highlight" as const }),
    },
  ]
}

export const ALWAYS = {
  command,
  savedIn: "The grant is saved in",
  before: {
    label: "0.12",
    calls: callsOf(always.before),
    saved: always.before.permissionsFile.allow.bash.includes(command)
      ? ".b4/permissions.json, for the app"
      : "",
  },
  after: {
    label: "0.13, when the resolver returns permissions",
    calls: callsOf(always.after),
    saved: always.after.threadGrants.first.bash.includes(command) ? "thread A's record" : "",
  },
} as const

// --- Figure 3 --------------------------------------------------------------

/** A digest, cut to what a reader can compare by eye. */
const short = (digest: string) => `${digest.slice(0, 12)}…`

const digest = short(handover.digest)
const [edit, test] = handover.firstRun.answers

export interface HandoverStep {
  readonly caller: string
  readonly request: string
  readonly status: number
  readonly tone: Tone
  readonly row: string
  readonly facts: readonly Fact[]
}

export const HANDOVER: readonly HandoverStep[] = [
  {
    caller: "controller",
    request: `PUT /workspace/sources/${digest}`,
    status: handover.upload.status,
    tone: "ok",
    row: "The files are stored under their digest",
    facts: [
      { name: "digest", value: short(handover.upload.body.digest) },
      { name: "status", value: handover.upload.body.status },
    ],
  },
  {
    caller: "another caller",
    request: "POST /threads",
    status: handover.refusedCreate.status,
    tone: "highlight",
    row: "Refused: it didn't upload those files",
    facts: [
      { name: "names", value: digest },
      { name: "code", value: handover.refusedCreate.body.error.details.code },
    ],
  },
  {
    caller: "controller",
    request: "POST /threads",
    status: handover.create.status,
    tone: "ok",
    row: "The thread is created, naming its files",
    facts: [{ name: "names", value: digest }],
  },
  {
    caller: "controller",
    request: "POST /threads/…/runs/stream",
    status: handover.firstRun.status,
    tone: "ok",
    row: "The files are checked again, and the agent works on them",
    facts: [
      { name: edit?.tool ?? "", value: JSON.parse(edit?.content ?? '""') as string },
      {
        name: test?.tool ?? "",
        value: `exit code ${(JSON.parse(test?.content ?? "{}") as { exitCode: number }).exitCode}`,
      },
    ],
  },
  {
    caller: "controller",
    request: "POST /threads/…/workspace/inspect",
    status: handover.read.status,
    tone: "ok",
    row: "The controller reads what the agent left",
    facts: [
      { name: "source", value: short(handover.read.sourceDigest) },
      { name: "add.js", value: handover.read.files["add.js"].trim() },
    ],
  },
]

/** The refused create, the step that surprises. */
export const OPENING_STEP = 1

export const HANDOVER_COPY = {
  requests: "Requests to the worker",
  result: "What came back",
} as const
