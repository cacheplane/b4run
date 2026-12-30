import { AsyncLocalStorage } from "node:async_hooks"
import { performance } from "node:perf_hooks"

// Keep telemetry out of adapter inputs, the canonical report and authorization.
// Only these fixed keys and numeric aggregates can reach the log.
const scans = new AsyncLocalStorage()
const phases = new Set([
  "resolution",
  "selectedRecoveryRouting",
  "globalScan",
  "listTagsAndReleases",
  "tagResolution",
  "managedReleases",
  "recoveryInventory",
  "recoveryRouting",
  "terminalPublication",
  "mainHistory",
  "historyMarker",
  "historyCandidate",
  "requiredCi",
  "selectedCandidate",
  "githubSnapshot",
  "actionsArtifacts",
  "releaseEvidence",
  "assetReads",
  "attestation",
  "smokeReceipts",
  "terminalReceipts",
  "npmMetadata",
  "npmBatchAudit",
  "npmPackages",
  "publisherHistory",
])

export async function withDiscoveryTimings(run, write = console.error) {
  const entries = Object.create(null)
  const start = performance.now()
  try {
    return await scans.run(entries, run)
  } finally {
    try {
      const totalMs = Math.round(performance.now() - start)
      const summary = Object.create(null)
      for (const [name, { calls, ms, maxMs }] of Object.entries(entries)) {
        summary[name] = { calls, ms: Math.round(ms), maxMs: Math.round(maxMs) }
      }
      write(`release-discovery-timing ${JSON.stringify({ totalMs, phases: summary })}`)
    } catch {
      // Logging must never change the observer result or mask its original error.
    }
  }
}

export function timeDiscovery(name, operation, ...args) {
  const entries = scans.getStore()
  if (!entries || !phases.has(name)) return operation(...args)
  return measure(entries, name, operation, args)
}

async function measure(entries, name, operation, args) {
  const start = performance.now()
  try {
    return await operation(...args)
  } finally {
    const elapsed = performance.now() - start
    entries[name] ??= { calls: 0, ms: 0, maxMs: 0 }
    const entry = entries[name]
    entry.calls++
    entry.ms += elapsed
    entry.maxMs = Math.max(entry.maxMs, elapsed)
  }
}
