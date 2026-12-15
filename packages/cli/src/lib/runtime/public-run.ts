import type { RuntimeRunRecord } from "@b4run/sdk/agent-protocol"
import { RECEIPT_WINDOW_MS } from "@b4run/sdk/internal/runtime-identity"
export function publicRun(row: RuntimeRunRecord) {
  const { lookup: _lookup, webhook, ...metadata } = row.metadata
  const visible =
    webhook &&
    (webhook.state === "pending" ||
      !metadata.settledAt ||
      Date.now() < Date.parse(metadata.settledAt) + RECEIPT_WINDOW_MS)
  return {
    ...row.run,
    metadata: { ...row.run.metadata, b4: { ...metadata, ...(visible ? { webhook } : {}) } },
  }
}
