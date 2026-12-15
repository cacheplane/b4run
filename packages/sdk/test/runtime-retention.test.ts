import { expect, it } from "vitest"
import {
  compactReplay,
  REPLAY_BYTES,
  REPLAY_WINDOW_MS,
  retainReplay,
} from "../src/internal/runtime-retention.ts"

it("compacts the minimal prefix at the byte and age boundaries and preserves only history fields", async () => {
  const payload = JSON.stringify({
    seq: 1,
    namespace: [],
    ownerRunId: null,
    eventId: "id",
    recordedAt: 2,
    event: {
      method: "values",
      params: { timestamp: 0, data: { messages: [{ id: "m" }], secret: "discard" } },
    },
  })
  const bytes = new TextEncoder().encode(payload).length
  const rows = [payload, JSON.stringify({ ...JSON.parse(payload), recordedAt: 5, seq: 2 })]
  const changes: unknown[] = []
  const driver = {
    page: async (after: number) => rows.slice(after),
    project: async (batch: readonly unknown[]) => {
      changes.push(...batch)
    },
  }
  const current = { throughSeq: 2, rawBytes: REPLAY_BYTES, oldestAt: 2, compactedThroughSeq: 0 }
  expect(await compactReplay(driver, current, REPLAY_WINDOW_MS + 1)).toEqual(current)
  for (const cut of [
    await compactReplay(driver, current, REPLAY_WINDOW_MS + 2),
    await compactReplay(driver, { ...current, rawBytes: REPLAY_BYTES + 1 }, 5),
  ]) {
    expect(cut.compactedThroughSeq).toBe(1)
    expect(cut.oldestAt).toBe(5)
    expect(cut.rawBytes).toBeLessThanOrEqual(REPLAY_BYTES + 1 - bytes)
  }
  expect(changes).toHaveLength(2)
  expect(JSON.stringify(changes)).toContain("messages")
  expect(JSON.stringify(changes)).not.toContain("secret")
})

it("accounts an inherited tail without claiming its missing prefix was recovered", async () => {
  const payload = JSON.stringify({ seq: 8, recordedAt: 0, event: { method: "updates" } })
  const driver = {
    page: async (after: number) => (after < 8 ? [payload] : []),
    project: async () => {},
  }
  const cut = await retainReplay(driver, 8, '{"throughSeq":8}', REPLAY_WINDOW_MS)
  expect(JSON.parse(cut!)).toMatchObject({
    throughSeq: 8,
    missingThroughSeq: 7,
    compactedThroughSeq: 8,
    rawBytes: 0,
  })
})
