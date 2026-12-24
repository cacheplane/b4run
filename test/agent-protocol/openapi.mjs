// Emit the client-generation profile without editing the pinned upstream bytes.
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"

const read = (path) => readFileSync(new URL(`./fixtures/${path}.json`, import.meta.url))
const source = read("upstream/openapi")
const correction = JSON.parse(read("corrections"))
assert.equal(createHash("sha256").update(source).digest("hex"), correction.sourceSha256)
const spec = JSON.parse(source)
const { RunStream, Run } = spec.components.schemas
assert.deepEqual(correction.operations, [
  {
    op: "remove",
    path: "/components/schemas/RunStream/allOf/1/required",
    expected: RunStream.allOf[1].required,
  },
])
assert.deepEqual(Run.allOf[1].required, RunStream.allOf[1].required)
delete RunStream.allOf[1].required

// Upstream a74ea425 marked only these thread operations deprecated after
// the final streaming release. The two Run streams remain active.
const deprecated = new Set([
  "open_thread_sse_stream",
  "open_thread_websocket_stream",
  "send_thread_streaming_command",
])
for (const methods of Object.values(spec.paths))
  for (const op of Object.values(methods))
    if (deprecated.delete(op.operationId)) op.deprecated = true
assert.equal(deprecated.size, 0)

const observer = spec.paths["/runs/{run_id}/stream"].get
observer.responses["200"].content = {
  "application/json": {
    schema: {
      type: "array",
      items: {
        type: "object",
        required: ["event", "data"],
        properties: { event: { type: "string" }, id: { type: "string" }, data: {} },
      },
    },
  },
  "text/event-stream": { schema: { type: "string" } },
}
observer.responses["406"] = { description: "No acceptable observer representation." }
process.stdout.write(`${JSON.stringify(spec, null, 2)}\n`)
