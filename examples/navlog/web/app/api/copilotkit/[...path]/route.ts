import { B4HttpAgent } from "@b4run/ag-ui/client"
import { createB4AgentRunner, forwardIdentity } from "@b4run/ag-ui/copilotkit-runtime"
import {
  CopilotRuntime,
  createCopilotRuntimeHandler,
  InMemoryAgentRunner,
} from "@copilotkit/runtime/v2"
import { briefJsonSchema } from "../../../brief/kit"
import { guardRequest } from "../../../lib/guarded-request"
import { copilotKitUserId, guardConfigFromEnv, upstreamHeaders } from "../../../lib/proxy-guard"
import { visitorContext } from "../../../lib/visitor-context"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const b4Url = process.env.B4_SERVER_URL ?? "http://127.0.0.1:3002"
const agentId = "/navlog#agent"
const agUiUrl = `${b4Url}/agui/${encodeURIComponent(agentId)}`

/**
 * Every upstream call (the run, `/info`'s capabilities read, and the runner's
 * replay of `GET /threads/:uuid`) carries THIS request's visitor id and, when
 * deployed, the internal token. The id travels by context rather than
 * constructor because the agent and runner are shared across requests.
 * `forwardIdentity` strips trusted headers from whatever the call carried first:
 * CopilotKit copies the browser's `authorization` and `x-*` headers onto the
 * agent for a run, so a browser-sent `x-b4-visitor` or `x-internal-token` is
 * dropped before the real one is set. Outside a guarded request there is no
 * visitor; it sends none rather than invent one, and the deployed server
 * refuses the call. See `lib/proxy-guard.ts` for the guards themselves.
 */
const guardedFetch = forwardIdentity({
  headers: ["x-b4-visitor", "x-internal-token", "b4-native-agent-id"],
  resolve: () => {
    const visitorId = visitorContext.getStore()?.visitorId
    if (visitorId === undefined) return undefined
    return {
      ...upstreamHeaders({ internalToken: guardConfigFromEnv().internalToken, visitorId }),
      "b4-native-agent-id": encodeURIComponent(agentId),
    }
  },
})

/**
 * CopilotKit's runner also keeps its own in-memory copy of each run, and its
 * thread, run and stop routes serve that copy without asking B4.run. This ties
 * each copy to the visitor who made it. Without it every visitor is the same
 * anonymous caller, and anyone who knows a thread id can read or stop it.
 * CopilotKit's thread list shows this id to the page, so it is never the cookie's.
 */
function identifyVisitor() {
  const visitorId = visitorContext.getStore()?.visitorId
  if (visitorId === undefined) throw new Error("No visitor for this CopilotKit request")
  const id = copilotKitUserId({ internalToken: guardConfigFromEnv().internalToken, visitorId })
  return { id, name: id }
}

/**
 * Every run asks for the planning brief kit's JSON Schema (`app/brief/kit.ts`):
 * B4.run binds it on the route's model as structured output, so the final
 * answer is `{ "ui": [...] }` that the chat and the Brief tab render as
 * components. Tool-calling turns are unaffected.
 */
const agent = new B4HttpAgent({
  url: agUiUrl,
  fetch: guardedFetch,
  responseSchema: briefJsonSchema,
})

const handler = createCopilotRuntimeHandler({
  runtime: new CopilotRuntime({
    agents: { default: agent },
    identifyUser: identifyVisitor,
    // Restores a thread on `connect` by replaying the server's stored events.
    // CopilotKit's own runner class is passed in, so `@b4run/ag-ui` never has to
    // resolve `@copilotkit/runtime` itself.
    runner: createB4AgentRunner(InMemoryAgentRunner, { url: b4Url, agentId, fetch: guardedFetch }),
  }),
  basePath: "/api/copilotkit",
})

async function guarded(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "copilotkit")
  if (guard.rejection !== undefined) return guard.rejection
  const response = await visitorContext.run({ visitorId: guard.visitorId }, () => handler(request))
  return guard.finish(response)
}

export const GET = guarded
export const POST = guarded
