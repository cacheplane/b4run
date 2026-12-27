import { describe, expect, it } from "vitest"
import pack from "./qualification-v1.json"
import v2 from "./qualification-v2.json"
import { replay } from "./trial.ts"
import fixture from "./trial-v1.json"

// Expectations are fixed before the synthetic submission, independently of the transcript.
const report = {
  ...pack,
  marker: "11111111-1111-4111-8111-111111111111",
  operationId: "22222222-2222-4222-8222-222222222222",
  accountInstance: "33333333-3333-4333-8333-333333333333",
  workspaceId: "44444444-4444-4444-8444-444444444444",
}
const [receipt, serving, smoke] = fixture.observations
if (!receipt?.revision || !serving || !smoke?.evidence) throw new Error("Incomplete trial fixture")
const { revision, scope, observedAtMs } = receipt
const route = "/hello#agent"
const result = smoke.evidence[route]
const other = "88888888-8888-4888-8888-888888888888"
const run = (...observations: unknown[]) => replay(report, { ...fixture, observations })

describe("offline LangSmith trial replay", () => {
  it("binds v2 evidence to the new stage and the original B4 route", () => {
    const review = { ...report, ...v2 }
    expect(() => replay(review, fixture)).toThrow(/does not match/)

    const attempt = { ...scope, stageSha256: v2.stageSha256 }
    const replayV2 = (key: string) =>
      replay(review, {
        ...fixture,
        attempt,
        observations: [
          { ...receipt, scope: attempt },
          { ...serving, scope: attempt },
          { ...smoke, scope: attempt, evidence: { [key]: result } },
        ],
      })
    expect(replayV2(route)).toMatchObject({
      status: "verified",
      assistants: { [route]: result.invoked },
    })
    expect(replayV2("hello")).toMatchObject({ status: "failed", assistants: {} })
  })

  it("can resume from each persisted prefix using reads alone", () => {
    expect(run()).toMatchObject({ status: "submitting", nextRead: "lookup" })
    expect(run(receipt)).toMatchObject({
      status: "deploying",
      nextRead: "inspect",
      revision,
    })
    expect(run(receipt, serving)).toMatchObject({
      status: "verifying",
      nextRead: "verify",
      revision,
    })
    expect(replay(report, fixture)).toMatchObject({
      status: "verified",
      nextRead: null,
      revision,
      assistants: { [route]: result.invoked },
    })
  })

  it("requires lookup after a lost response and tolerates a duplicate receipt", () => {
    const lost = { scope, observedAtMs: observedAtMs - 1, kind: "interrupted" }
    expect(run(lost)).toMatchObject({
      status: "unconfirmed",
      nextRead: "lookup",
      revision: null,
    })
    expect(run(lost, serving, smoke).status).toBe("unconfirmed")
    const duplicate = { ...receipt, observedAtMs: serving.observedAtMs + 1 }
    expect(run(lost, receipt, serving, duplicate, smoke).status).toBe("verified")
  })

  it("keeps a failed build terminal even if success arrives later", () => {
    const failure = { scope, observedAtMs: observedAtMs + 1, kind: "rejected" }
    expect(run(receipt, failure, serving, smoke)).toMatchObject({
      status: "failed",
      nextRead: null,
      revision,
      assistants: {},
    })
  })

  it("requires a serving observation after the receipt or reconciliation", () => {
    const interrupted = { kind: "interrupted", scope, observedAtMs: serving.observedAtMs + 1 }
    expect(run(receipt, smoke).status).toBe("unconfirmed")
    expect(run(receipt, serving, interrupted, smoke)).toMatchObject({
      status: "unconfirmed",
      nextRead: "lookup",
      revision,
    })
  })

  it.each(["deploymentId", "revisionId"])("never substitutes another %s", (field) => {
    const replacement = { ...revision, [field]: other }
    for (const event of [receipt, serving, smoke]) {
      const changed = {
        ...event,
        revision: replacement,
        observedAtMs: smoke.observedAtMs + 1,
      }
      expect(run(receipt, serving, changed)).toMatchObject({
        status: "unconfirmed",
        revision,
        nextRead: "lookup",
        assistants: {},
      })
    }
  })

  it("ignores stale, wrong-scope and terminal callbacks", () => {
    const rejected = {
      kind: "rejected",
      scope,
      observedAtMs: smoke.observedAtMs + 1,
    }
    const unrelated = Object.keys(scope).map((field) => ({
      ...rejected,
      scope: {
        ...scope,
        [field]: field === "stageSha256" ? "0".repeat(64) : other,
      },
    }))
    expect(
      run(receipt, { ...rejected, observedAtMs }, ...unrelated, serving, smoke, rejected).status,
    ).toBe("verified")
  })

  it("refuses a different source or stage, extra fields and unknown versions", () => {
    for (const field of ["treeSha256", "stageSha256"]) {
      expect(() => replay({ ...report, [field]: "0".repeat(64) }, fixture)).toThrow()
    }
    expect(() => run({ ...receipt, headers: {} })).toThrow()
    expect(() => replay(report, { ...fixture, schema: "unknown" })).toThrow()
  })

  it("rejects relabeling both the transcript and its observations", () => {
    const evidence = { [route]: { ...result, marker: other } }
    const observations = [receipt, serving, { ...smoke, evidence }]
    expect(() => replay(report, { ...fixture, marker: other, observations })).toThrow()
    const attempt = { ...fixture.attempt, workspaceId: other }
    const changed = fixture.observations.map((event) => ({ ...event, scope: attempt }))
    expect(() => replay(report, { ...fixture, attempt, observations: changed })).toThrow()
  })

  it("requires the exact reviewed routes and distinct assistants", () => {
    const second = "/release-notes#agent"
    const evidence = { [route]: result, [second]: result }
    expect(run(receipt, serving, { ...smoke, evidence: { [second]: result } }).status).toBe(
      "failed",
    )
    expect(run(receipt, serving, { ...smoke, evidence }).status).toBe("failed")
    const multi = {
      ...report,
      graphs: {
        ...report.graphs,
        [second]: "./.b4/build/release-notes.ts:graph",
      },
    }
    const trial = {
      ...fixture,
      observations: [receipt, serving, { ...smoke, evidence }],
    }
    expect(replay(multi, trial).status).toBe("failed")
  })

  it.each([
    { discovered: [] },
    { discovered: [result.invoked, other] },
    { invoked: other },
    { marker: other },
    { authenticated: false },
    { toolObserved: false },
    { replyVerified: false },
    ...result.denied.map((skip) => ({
      denied: result.denied.filter((probe) => probe !== skip),
    })),
  ])("fails closed on incomplete smoke evidence %j", (patch) => {
    const evidence = { [route]: { ...result, ...patch } }
    expect(run(receipt, serving, { ...smoke, evidence })).toMatchObject({
      status: "failed",
      revision,
      assistants: {},
    })
  })
})
