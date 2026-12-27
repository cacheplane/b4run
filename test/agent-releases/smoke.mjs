// Run against a disposable npm ci reconstruction of one of our own fixtures.
// No provider calls. A scripted response asks the real packaged graph to call
// a tool, then we check what the graph sends on its second request.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"

const [, , rebuilt, marker, reportPath, example] = process.argv
const root = resolve(rebuilt)
const load = (file) => import(pathToFileURL(resolve(root, file)).href)
const config = JSON.parse(await readFile(resolve(root, "langgraph.json"), "utf8"))
const report = JSON.parse(await readFile(reportPath, "utf8"))
assert.ok(["hello", "release-notes"].includes(example))
const hello = example === "hello"
const route = hello ? "/hello#agent" : "/release-notes#agent"
const hostedKey = example
const entry = `./.b4/build/${example}.ts:graph`
assert.equal(report.schema, "b4-langsmith-pack-v2")
assert.equal(report.target, "langsmith")
assert.equal(report.auth, true)
assert.equal(report.verification, "unverified")
assert.deepEqual(report.graphs, { [route]: entry })
assert.deepEqual(config.graphs, { [hostedKey]: entry })

const name = hello ? "greet" : "changelog"
const args = hello ? { name: "Ada" } : { version: "1.0.0" }
const expected = hello ? "Hello, Ada!" : "Fixed import retries"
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

assert.equal(config.auth.disable_studio_auth, true)
const [authFile, authExport] = config.auth.path.split(":")
// The pinned LangGraph SDK stores the server callbacks in this internal registry.
// Recheck this contract when updating the SDK fixture.
const { authenticate, callbacks } = (await load(authFile))[authExport]["~handlerCache"]
const signIn = (authorization) =>
  authenticate(
    new Request("https://graph.test/threads", {
      method: "POST",
      headers: authorization ? { authorization } : {},
    }),
  )
function bindTokens(owner, peer) {
  for (const [name, token] of Object.entries({
    B4_TRIAL_TOKEN: owner,
    B4_TRIAL_PEER_TOKEN: peer,
  })) {
    if (token === undefined) delete process.env[name]
    else process.env[name] = token
  }
}
const ownerToken = randomUUID()
const peerToken = randomUUID()
const ownerHeader = `Bearer ${ownerToken}`
const peerHeader = `Bearer ${peerToken}`
bindTokens(ownerToken, undefined)
await assert.rejects(signIn(ownerHeader), { status: 401 })
bindTokens(ownerToken, ownerToken)
await assert.rejects(signIn(ownerHeader), { status: 401 })
bindTokens(undefined, peerToken)
await assert.rejects(signIn(peerHeader), { status: 401 })
bindTokens(" ", peerToken)
await assert.rejects(signIn(peerHeader), { status: 401 })
bindTokens(ownerToken, peerToken)
await assert.rejects(signIn(), { status: 401 })
await assert.rejects(signIn("Bearer other"), { status: 401 })
const owner = await signIn(ownerHeader)
const peer = await signIn(peerHeader)
bindTokens(undefined, undefined)
assert.equal(owner.identity, "trial-owner")
assert.equal(peer.identity, "trial-peer")
for (const user of [owner, peer]) {
  assert.deepEqual(user.b4_principal, { id: user.identity })
  const filter = { "b4:owner": user.identity }
  const value = { metadata: { "b4:owner": "forged" } }
  await callbacks["threads:create"]({ user, value })
  assert.deepEqual(value.metadata, filter)
  for (const action of ["read", "search", "update", "delete", "create_run"]) {
    assert.deepEqual(await callbacks[`threads:${action}`]({ user, value: {} }), filter)
  }
  assert.equal(await callbacks["threads:update"]({ user, value }), false)
  assert.equal(await callbacks["assistants:search"]({ user, value: {} }), true)
  assert.equal(await callbacks["*"]({ user, value: {} }), false)
}

const policy = (await load("src/thread-access.ts")).default
const principal = owner.b4_principal
const { stamp } = await policy.create({ principal })
const thread = { access: stamp }
for (const action of ["read", "update"]) {
  assert.equal((await policy.fallback({ principal, action, thread })).decision, "allow")
  assert.equal(
    (await policy.fallback({ principal: peer.b4_principal, action, thread })).decision,
    "deny",
  )
  assert.equal((await policy.fallback({ action, thread })).decision, "deny")
}

const [graphFile, graphExport] = config.graphs[hostedKey].split(":")
const graph = (await load(graphFile))[graphExport]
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
