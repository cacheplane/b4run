// This file is copied into the clean installation before execution.
import assert from "node:assert/strict"
import { encodeAgUiEvent } from "@b4run/ag-ui/sse"
import { createPostgresStore } from "@b4run/postgres-storage"
import { postgresRuntimeStorage } from "@b4run/postgres-storage/node"
import { AGENT_PROTOCOL_VERSIONS } from "@b4run/sdk/agent-protocol"
import corpus from "@b4run/sdk/agent-protocol.fixtures.json" with { type: "json" }
import schema from "@b4run/sdk/agent-protocol.schema.json" with { type: "json" }
import { createSqliteStore, sqliteRuntimeStorage } from "@b4run/sqlite-storage"

assert.ok(schema.$defs && corpus.manifest)
const event = { type: "RUN_STARTED", threadId: "thread", runId: "run" }
const frame = new TextDecoder().decode(encodeAgUiEvent(event))
assert.deepEqual(JSON.parse(frame.slice("data: ".length)), event)
const proto = encodeAgUiEvent(event, "application/vnd.ag-ui.event+proto")
assert.equal(new DataView(proto.buffer, proto.byteOffset).getUint32(0), proto.length - 4)
const message = corpus.upstream.find(
  (test) => test.schema === "Message" && test.correctedValid,
).value
assert.deepEqual(Object.keys(message).sort(), ["content", "role"])
const store = createSqliteStore({ path: ":memory:" })
try {
  const item = { namespace: ["generic"], key: "message", value: message }
  await store.put(item)
  assert.deepEqual((await store.get(item)).item.value, message)
} finally {
  await store.close()
}
for (const key of ["openapi", "cddl"])
  assert.equal(corpus.manifest.versions[key], AGENT_PROTOCOL_VERSIONS[key])
for (const fn of [
  createSqliteStore,
  sqliteRuntimeStorage,
  createPostgresStore,
  postgresRuntimeStorage,
])
  assert.equal(typeof fn, "function")
