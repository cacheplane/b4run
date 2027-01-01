import recording from "./capture.json"

/*
 * Everything the code-fixing post's figures say. The figures' own words are
 * written here; diffs, test results, digests and errors are read from
 * capture.json, which capture.mts records from the example. Do not retype one
 * here.
 */

interface TestResult {
  readonly name: string
  readonly passed: boolean
  readonly error?: string
}

/** The lines a fix adds and removes, without the diff's headers and context. */
const changedLines = (diff: string) =>
  diff.split("\n").filter((line) => /^[+-](?![+-]{2} )/.test(line))

const fix = (id: keyof typeof recording.fixes) => {
  const { diff, visible, independent } = recording.fixes[id]
  return {
    lines: changedLines(diff),
    visible: visible as readonly TestResult[],
    independent: independent as readonly TestResult[],
  }
}

/** Four versions of the sample's src/cli.ts, and what the two test suites said about each. */
export const FIXES = [
  {
    id: "unchanged",
    label: "No fix",
    summary: "The bug is still there. The visible test fails, and so do two of the three checks.",
    ...fix("unchanged"),
  },
  {
    id: "declared",
    label: "Declare --dry-run",
    summary: "The visible test passes, but the independent checks find that --cap is still broken.",
    ...fix("declared"),
  },
  {
    id: "allowed",
    label: "Allow unknown options",
    summary:
      "All four tests pass on the host. In the example, a fix like this would go on to a person.",
    ...fix("allowed"),
  },
  {
    id: "reference",
    label: "The repository's fix",
    summary: "All four tests pass on the host here too, with a different change.",
    ...fix("reference"),
  },
] as const

export const OPENING_FIX = "declared"

export const FIX_COPY = {
  question: "Which fix would you accept?",
  change: "The change to src/cli.ts",
  none: "None. This is the code with the bug.",
  tests: "What the tests said",
  visible: "Visible test, which the model can read and run",
  independent: "Independent checks, kept out of its workspace",
  passed: "passed",
  failed: "failed",
  note: "Run on the host, not in the verifier's container.",
} as const

const { reviewed, nothing, workspace, candidate, test } = recording.review

const short = (digest: string) => digest.slice(0, 12)

export const REVIEWED = {
  change: "The repository's fix to src/cli.ts",
  digest: short(reviewed),
} as const

interface ReviewCase {
  readonly id: string
  readonly label: string
  readonly summary: string
  /** What is different by the time the export tool runs. */
  readonly change: string
  readonly digest: string
  /** The tool's error. Without one, the digests matched. */
  readonly error?: string
}

/** What the export tool finds when it runs, and what it does about it. */
export const REVIEW_CASES: readonly ReviewCase[] = [
  {
    id: "nothing",
    label: "Nothing",
    summary: "The workspace still holds the recorded fix, so the tool goes on to verify it again.",
    change: "Nothing",
    digest: short(nothing.found),
  },
  {
    id: "workspace",
    label: "The workspace",
    summary:
      "Refused. The new code passes every test on the host too, but it isn't the code you approved.",
    change: "src/cli.ts now allows unknown options instead",
    digest: short(workspace.found),
    error: workspace.error,
  },
  {
    id: "candidate",
    label: "The proposed fix",
    summary: "Refused. The newer fix passed verification too, but it needs its own approval.",
    change: "The agent had a different fix verified",
    digest: short(candidate.found),
    error: candidate.error,
  },
  {
    id: "test",
    label: "The test file",
    summary: "Refused. The fix is the one you reviewed, but the agent may not change a test.",
    change: `test/cli.test.ts lost ${test.removed}`,
    digest: "None. The tool stopped before making one.",
    error: test.error,
  },
]

export const OPENING_REVIEW = "workspace"

export const REVIEW_COPY = {
  question: "What changed after you reviewed it?",
  reviewed: "What you reviewed",
  found: "What the export tool found",
  fix: "Fix",
  changed: "Changed since",
  digest: "Digest",
  match: "The digests match",
  refused: "Refused",
  note: "Recorded with the example's own review code, a workspace in memory, and the host's test results as the verification record. Every case stops before the container: with nothing changed, the real tool verifies the fix there again before it exports.",
} as const
