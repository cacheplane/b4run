import { B4HttpAgent } from "@b4run/ag-ui/client"
import { createB4AgentRunner } from "@b4run/ag-ui/copilotkit-runtime"
import {
  CopilotRuntime,
  createCopilotRuntimeHandler,
  InMemoryAgentRunner,
} from "@copilotkit/runtime/v2"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const b4Url = process.env.B4_SERVER_URL ?? "http://127.0.0.1:3001"
const agentId = "/chat#agent"
const agUiUrl = `${b4Url}/agui/${encodeURIComponent(agentId)}`

const handler = createCopilotRuntimeHandler({
  runtime: new CopilotRuntime({
    agents: { default: new B4HttpAgent({ url: agUiUrl }) },
    // `connect` restores a thread by replaying the `values.agui` snapshot that `GET /threads/:uuid` returns from the B4.run
    // server, so a reload (or a restarted Next process) brings the chat back. This local
    // example has no callers to tell apart, so the replay uses the default `fetch`; an app
    // with users passes a `fetch` that carries the current caller, and `identifyUser` for
    // the copy CopilotKit's runner keeps (see the navlog example).
    runner: createB4AgentRunner(InMemoryAgentRunner, { url: b4Url, agentId }),
  }),
  basePath: "/api/copilotkit",
})

export const GET = handler
export const POST = handler
