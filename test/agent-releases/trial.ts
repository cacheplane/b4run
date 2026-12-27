import { isDeepStrictEqual } from "node:util"
import { z } from "zod"

const digest = z.string().regex(/^[a-f0-9]{64}$/)
const attempt = z.strictObject({
  operationId: z.uuid(),
  accountInstance: z.uuid(),
  workspaceId: z.uuid(),
  stageSha256: digest,
})
const revision = z.strictObject({
  deploymentId: z.uuid(),
  revisionId: z.uuid(),
})
const probe = z.enum([
  "anonymousInvoke",
  "anonymousReadThread",
  "anonymousUpdateThread",
  "unrelatedInvoke",
  "unrelatedReadThread",
  "unrelatedUpdateThread",
])
const smoke = z.strictObject({
  discovered: z.array(z.uuid()),
  invoked: z.uuid(),
  marker: z.uuid(),
  authenticated: z.boolean(),
  toolObserved: z.boolean(),
  replyVerified: z.boolean(),
  denied: z.array(probe),
})
const common = { scope: attempt, observedAtMs: z.int().nonnegative() }
const observation = z.discriminatedUnion("kind", [
  z.strictObject({ ...common, kind: z.literal("interrupted") }),
  z.strictObject({ ...common, kind: z.literal("rejected") }),
  z.strictObject({ ...common, kind: z.literal("correlated"), revision }),
  z.strictObject({ ...common, kind: z.literal("serving"), revision }),
  z.strictObject({
    ...common,
    kind: z.literal("smoke"),
    revision,
    evidence: z.record(z.string(), smoke),
  }),
])
const transcript = z.strictObject({
  schema: z.literal("b4-langsmith-trial-v1"),
  treeSha256: digest,
  marker: z.uuid(),
  attempt,
  observations: z.array(observation),
})

const reads = {
  submitting: "lookup",
  deploying: "inspect",
  verifying: "verify",
  unconfirmed: "lookup",
  verified: null,
  failed: null,
} as const

type ReviewedTrial = z.infer<typeof attempt> & {
  treeSha256: string
  marker: string
  graphs: Record<string, string>
}

function completeSmoke(review: ReviewedTrial, evidence: Record<string, z.infer<typeof smoke>>) {
  const entries = Object.entries(evidence)
  const routes = Object.keys(review.graphs)
  return (
    entries.length === routes.length &&
    new Set(entries.map(([, result]) => result.invoked)).size === routes.length &&
    entries.every(
      ([route, result]) =>
        routes.includes(route) &&
        result.discovered.length === 1 &&
        result.discovered[0] === result.invoked &&
        result.marker === review.marker &&
        result.authenticated &&
        result.toolObserved &&
        result.replyVerified &&
        new Set(result.denied).size === probe.options.length,
    )
  )
}

// Replay synthetic observations after the Mac recorded its submission decision.
// The report has already been reviewed. A replay never authorizes a real deployment.
export function replay(review: ReviewedTrial, input: unknown) {
  const trial = transcript.parse(input)
  const { operationId, accountInstance, workspaceId, stageSha256 } = review
  if (
    !Object.keys(review.graphs).length ||
    trial.treeSha256 !== review.treeSha256 ||
    trial.marker !== review.marker ||
    !isDeepStrictEqual(trial.attempt, { operationId, accountInstance, workspaceId, stageSha256 })
  ) {
    throw new Error("Transcript does not match the reviewed trial")
  }
  let status: keyof typeof reads = "submitting"
  let pinned: z.infer<typeof revision> | null = null
  let observedAtMs = -1
  let assistants: Record<string, string> = {}
  for (const event of trial.observations) {
    if (status === "verified" || status === "failed") break
    if (event.observedAtMs <= observedAtMs || !isDeepStrictEqual(event.scope, trial.attempt))
      continue
    observedAtMs = event.observedAtMs
    if (event.kind === "interrupted") {
      status = "unconfirmed"
    } else if (event.kind === "rejected") {
      status = "failed"
    } else if (event.kind === "correlated") {
      pinned ??= event.revision
      if (!isDeepStrictEqual(pinned, event.revision)) status = "unconfirmed"
      else if (status !== "verifying") status = "deploying"
    } else if (
      !isDeepStrictEqual(pinned, event.revision) ||
      (status !== "deploying" && status !== "verifying")
    ) {
      status = "unconfirmed"
    } else if (event.kind === "serving") {
      status = "verifying"
    } else if (status !== "verifying") {
      status = "unconfirmed"
    } else if (!completeSmoke(review, event.evidence)) {
      status = "failed"
    } else {
      status = "verified"
      assistants = Object.fromEntries(
        Object.entries(event.evidence).map(([route, result]) => [route, result.invoked]),
      )
    }
  }
  return { status, nextRead: reads[status], revision: pinned, assistants }
}
