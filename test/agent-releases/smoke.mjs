// Run against a disposable npm ci reconstruction of one of our own fixtures.
// No provider calls. A scripted response asks the real packaged graph to call
// a tool, then we check what the graph sends on its second request.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"

const root = resolve(process.argv[2])
const load = (file) => import(pathToFileURL(resolve(root, file)).href)
const config = JSON.parse(await readFile(resolve(root, "langgraph.json"), "utf8"))
const [route] = Object.keys(config.graphs)
assert.deepEqual(Object.keys(config.graphs), [route])
assert.ok(["/hello#agent", "/release-notes#agent"].includes(route))
const hello = route === "/hello#agent"
const name = hello ? "greet" : "changelog"
const args = hello ? { name: "Ada" } : { version: "1.0.0" }
const expected = hello ? "Hello, Ada!" : "Fixed import retries"
const marker = process.argv[3]
assert.match(marker, /^[0-9a-f-]{36}$/)

process.env.OPENAI_API_KEY = "test-only"
process.env.OPENAI_BASE_URL = "http://127.0.0.1:1/v1"
process.env.LANGSMITH_TRACING = "false"
const requests = []
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init)
  assert.equal(request.url, "http://127.0.0.1:1/v1/chat/completions")
  const body = await request.json()
  requests.push(body)
  const first = requests.length === 1
  const call = {
    id: "call_1",
    type: "function",
    function: { name, arguments: JSON.stringify(args) },
  }
  const message = first
    ? { role: "assistant", content: null, tool_calls: [call] }
    : { role: "assistant", content: "Complete" }
  const finish_reason = first ? "tool_calls" : "stop"
  const base = { id: `chatcmpl_trial_${requests.length}`, created: 1, model: "gpt-5.4-mini" }
  if (!body.stream)
    return Response.json({
      ...base,
      object: "chat.completion",
      choices: [{ index: 0, message, finish_reason }],
    })
  if (first) call.index = 0
  const chunk = {
    ...base,
    object: "chat.completion.chunk",
    choices: [{ index: 0, delta: message, finish_reason }],
  }
  return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
    headers: { "Content-Type": "text/event-stream" },
  })
}

const auth = (await load("src/auth.ts")).default
const policy = (await load("src/thread-access.ts")).default
const token = randomUUID()
process.env.B4_TRIAL_TOKEN = token
const authenticate = (authorization) =>
  auth.authenticate({ headers: { authorization }, method: "POST", url: "/runs" })
assert.equal((await authenticate(undefined)).status, 401)
assert.equal((await authenticate("Bearer other")).status, 401)
const principal = await authenticate(`Bearer ${token}`)
assert.equal(principal.id, "trial-owner")
const { stamp } = await policy.create({ principal })
const thread = { access: stamp }
for (const action of ["read", "update"]) {
  assert.equal((await policy.fallback({ principal, action, thread })).decision, "allow")
  assert.equal(
    (await policy.fallback({ principal: { id: "other" }, action, thread })).decision,
    "deny",
  )
  assert.equal((await policy.fallback({ action, thread })).decision, "deny")
}

assert.ok((await load(config.auth.path.split(":")[0])).auth)
const { graph } = await load(config.graphs[route].split(":")[0])
const result = await graph.invoke(
  { messages: [{ role: "user", content: hello ? "Greet Ada" : "Draft notes for 1.0.0" }] },
  { configurable: { thread_id: randomUUID() }, recursionLimit: 8 },
)
assert.equal(requests.length, 2)
const definition = requests[0].tools.find((tool) => tool.function.name === name).function
assert.deepEqual(definition.parameters.required, Object.keys(args))
const response = requests[1].messages.find((message) => message.role === "tool")
assert.ok(response.content.includes(expected))
assert.ok(response.content.includes(marker))
assert.equal(result.messages.at(-1).content, "Complete")
console.log(`${route} passed locally with a scripted model. Hosted status unverified.`)
