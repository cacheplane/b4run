import record from "./record.json"

/*
 * Everything the software factory post's figures say. Figure 1 is a reading of sources: each
 * answer is the author's, and carries the page it rests on. Figure 2 is built from
 * record.json, which quotes the repository's design notes: it is not a recording.
 */

// --- Figure 1: is it a factory? -------------------------------------------

export type Answer = "yes" | "partly" | "no" | "unsaid"

export const ANSWERS: Readonly<Record<Answer, { text: string; tone?: "ok" | "highlight" }>> = {
  yes: { text: "Yes", tone: "ok" },
  partly: { text: "Partly" },
  no: { text: "No", tone: "highlight" },
  unsaid: { text: "The plan doesn't say" },
}

export const TESTS = [
  "Is the work similar, and steady?",
  "Is every change built in one environment?",
  "Is the check out of the builders' reach?",
  "Does a named person answer for it?",
] as const

export interface Source {
  readonly label: string
  readonly href: string
}

const SOURCES = {
  nato: {
    label: "1968 NATO conference report",
    href: "http://homepages.cs.ncl.ac.uk/brian.randell/NATO/nato1968.PDF",
  },
  sdc: {
    label: "Cusumano and Finnell on SDC, 1987",
    href: "https://archive.org/details/ussoftwarefactor00cusu",
  },
  toshiba: {
    label: "Cusumano on Toshiba, 1987",
    href: "https://archive.org/details/toshibasfuchusof00cusu",
  },
  example: {
    label: "The example's page",
    href: "/docs/recipes/software-factory",
  },
} as const satisfies Readonly<Record<string, Source>>

export type CaseId = "bemer" | "sdc" | "toshiba" | "schedule" | "example"

export interface FactoryCase {
  readonly id: CaseId
  readonly label: string
  readonly verdict: string
  /** One per entry of TESTS, in order. */
  readonly answers: readonly { readonly answer: Answer; readonly because: string }[]
  /** Absent for the case I made up. */
  readonly source?: Source
}

export const OPENING_CASE: CaseId = "sdc"

export const CASES_COPY = {
  question: "Is it a factory?",
  reading: "The answers are my reading of the source, not a measurement.",
  source: "Source",
  noSource: "a typical setup I made up, not a product",
} as const

export const CASES: readonly FactoryCase[] = [
  {
    id: "bemer",
    label: "Bemer's plan, 1968",
    verdict: "Not yet. About a quarter was built, and the other answers are open.",
    answers: [
      { answer: "unsaid", because: "It describes tools, not the work they're for." },
      { answer: "yes", because: "Nothing should be built outside it." },
      {
        answer: "unsaid",
        because: "It lists quality control. His checklist asks if an independent group does it.",
      },
      {
        answer: "unsaid",
        because: "Nobody is named. His checklist asks for responsible project managers.",
      },
    ],
    source: SOURCES.nato,
  },
  {
    id: "sdc",
    label: "SDC, 1970s",
    verdict: "Not for long. The biggest problem was the work.",
    answers: [
      { answer: "no", because: "Contract projects came and went, and each one was different." },
      { answer: "partly", because: "One facility, but some planned tools never arrived." },
      { answer: "yes", because: "Testing was a separate group." },
      {
        answer: "partly",
        because: "Each project had a program office, with little control over the factory.",
      },
    ],
    source: SOURCES.sdc,
  },
  {
    id: "toshiba",
    label: "Toshiba, 1977",
    verdict: "Mostly. The work stayed similar, but nobody ran the whole factory.",
    answers: [
      { answer: "yes", because: "Control software for power plants and steel mills." },
      { answer: "yes", because: "One facility and one shared workbench of tools." },
      {
        answer: "partly",
        because:
          "Each section reviewed its own phase. Quality assurance reviewed the end of factory testing.",
      },
      { answer: "partly", because: "Projects had managers. The factory had no single one." },
    ],
    source: SOURCES.toshiba,
  },
  {
    id: "schedule",
    label: "An agent on a schedule",
    verdict: "No. It's an agent with a cron job, which can still be useful.",
    answers: [
      { answer: "yes", because: "Say it updates dependencies every night." },
      { answer: "no", because: "It works in whatever checkout the job has." },
      { answer: "no", because: "It can edit the tests that grade it." },
      { answer: "no", because: "Nobody is named until something breaks." },
    ],
  },
  {
    id: "example",
    label: "Our example",
    verdict: "Not fully. The work isn't steady yet, and one suite's report can still be forged.",
    answers: [
      { answer: "partly", because: "Three small fixes to one repository so far." },
      { answer: "yes", because: "A container built for the work order's commit." },
      {
        answer: "partly",
        because: "The builder can't report a verdict, but its code runs beside the checks.",
      },
      { answer: "yes", because: "A person adopts the fix as their own pull request." },
    ],
    source: SOURCES.example,
  },
]

// --- Figure 2: who chose the verdict? -------------------------------------

export interface VerdictRow {
  readonly question: string
  readonly text: string
  readonly tone?: "ok" | "danger" | "highlight"
}

const suite = (verdict: string): VerdictRow["text"] => (verdict === "pass" ? "Passed" : "Failed")
const { before, during, later } = record

export const VERDICT = {
  candidateLabel: "A correct fix, with a process that overwrites the built file",
  candidate:
    "The overwritten file fails the independent check. So a failure here is the candidate's doing, not the fix's.",
  beforeLabel: "One container, build output skipped",
  afterLabel: "One container per suite, nothing skipped",
  before: [
    { question: "Visible tests", text: suite(before.checks.visible), tone: "ok" },
    {
      question: "Tamper check",
      text: before.checks.tamper === "none" ? "Saw nothing" : "Saw the change",
      tone: "highlight",
    },
    {
      question: "Independent check",
      text: `${suite(before.checks.independent)}, on the candidate's file`,
      tone: "danger",
    },
  ],
  after: [
    {
      question: "If it writes during the visible tests",
      text: during.checks.tamper === "visible" ? "Rejected: a file changed" : "Not noticed",
      tone: "ok",
    },
    {
      question: "If it waits 60 seconds",
      text: `${suite(later.checks.independent)}: both containers are gone by then`,
      tone: "ok",
    },
  ],
  source:
    "From the example's design notes, not a new run. The result on the old verifier is from an earlier version of this payload.",
} as const satisfies Readonly<Record<string, string | readonly VerdictRow[]>>
