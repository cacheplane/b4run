import { HttpAgent, type HttpAgentConfig } from "@ag-ui/client"
import type { AgentCapabilities, RunAgentInput } from "@ag-ui/core"
import { AgentCapabilitiesSchema } from "@ag-ui/core/schemas"

/**
 * How long `getCapabilities()` waits for B4.run. CopilotKit's runtime awaits
 * every agent's capabilities before it answers `/info`, so a server that
 * accepts the connection and then hangs would hang `/info` with it.
 */
const CAPABILITIES_TIMEOUT_MS = 10_000

/**
 * The `forwardedProps` key CopilotKit's browser core adds to every run from
 * 1.82.0. Only CopilotKit's own runtime reads it, and B4.run refuses a key the
 * route does not allow, so sending it on would fail every run.
 */
const COPILOTKIT_REQUEST_ID = "__copilotkitRequestId"

/**
 * An AG-UI `HttpAgent` for a B4.run route that can also report what the route
 * honors. `getCapabilities()` reads the standard Agent resource for the native route, with the same headers and `fetch`, so a caller
 * that is allowed to run the route is the caller that sees its capabilities.
 *
 * CopilotKit's runtime calls `getCapabilities()` for every registered agent
 * when it answers `/info`; a plain `HttpAgent` does not implement it, so its
 * capabilities are never reported.
 *
 * A server that answers with anything but a 2xx — including a B4.run release
 * that predates the endpoint (404) or route middleware refusing the caller —
 * makes it throw rather than report an empty document: AG-UI reads an absent
 * field as unknown, and an empty object would claim "nothing declared" as if
 * the server had said so. So does a server that has not answered within
 * ten seconds.
 *
 * With a `responseSchema`, every run's `forwardedProps` also carries
 * `responseSchema`, which B4.run binds on the route's root model as the
 * provider's structured output. The route must allow that key in
 * `server.agui.clientForwardedProps`.
 *
 * CopilotKit's own `__copilotkitRequestId` is left out of `forwardedProps`:
 * a route refuses a key it does not allow. Every other key is sent as given.
 */
export class B4HttpAgent extends HttpAgent {
  /** The JSON Schema every run asks the route's final answer to match, if any. */
  readonly responseSchema: Readonly<Record<string, unknown>> | undefined

  constructor(config: B4HttpAgentConfig) {
    super(config)
    const send = this.fetch
    this.fetch = async (url, init) => {
      const response = await send(url, init)
      if (response.status !== 409 || init.method !== "POST" || typeof init.body !== "string")
        return response
      const body: unknown = await response
        .clone()
        .json()
        .catch(() => null)
      if (
        !isRecord(body) ||
        body.code !== "submission_already_accepted" ||
        !isRecord(body.metadata)
      )
        return response
      const b4 = body.metadata.b4
      if (!isRecord(b4) || b4.v !== 1 || !isRecord(b4.receipt)) return response
      const { threadId, runId, receipt } = b4
      if (
        !canonicalId(threadId) ||
        !canonicalId(runId) ||
        receipt.submissionKind !== "agui" ||
        receipt.runId !== runId ||
        receipt.replayed !== true ||
        typeof receipt.submissionId !== "string" ||
        receipt.submissionId !== JSON.parse(init.body).runId
      )
        return response
      await response.body?.cancel()
      throw new B4SubmissionAcceptedError(threadId, runId, receipt)
    }
    this.responseSchema = config.responseSchema
  }

  protected override requestInit(input: RunAgentInput): RequestInit {
    const init = super.requestInit(input)
    const body = JSON.parse(String(init.body)) as Record<string, unknown>
    const sent = isRecord(body.forwardedProps) ? body.forwardedProps : {}
    if (this.responseSchema === undefined && !(COPILOTKIT_REQUEST_ID in sent)) return init
    const { [COPILOTKIT_REQUEST_ID]: _requestId, ...forwardedProps } = sent
    return {
      ...init,
      body: JSON.stringify({
        ...body,
        forwardedProps: {
          ...forwardedProps,
          ...(this.responseSchema !== undefined ? { responseSchema: this.responseSchema } : {}),
        },
      }),
    }
  }

  /**
   * `HttpAgent.clone()` builds the copy with `Object.create` and copies only
   * the fields it knows, so the schema is copied here. CopilotKit clones the
   * registered agent for every run.
   */
  override clone(): B4HttpAgent {
    const copy = super.clone() as B4HttpAgent
    ;(copy as { responseSchema: Readonly<Record<string, unknown>> | undefined }).responseSchema =
      this.responseSchema
    return copy
  }

  async getCapabilities(): Promise<AgentCapabilities> {
    const match = /^(.*)\/agui\/([^/?#]+)$/.exec(this.url)
    if (!match?.[2]) throw new Error("Expected an AG-UI route URL")
    const id = decodeURIComponent(match[2])
    const agentUrl = `${match[1]}/agents/${match[2]}`
    const response = await this.fetch(agentUrl, {
      headers: { ...withoutHeader(this.headers, "accept"), Accept: "application/json" },
      method: "GET",
      signal: AbortSignal.timeout(CAPABILITIES_TIMEOUT_MS),
    })
    if (!response.ok) {
      await response.body?.cancel()
      throw new Error(`B4.run capabilities request failed: ${response.status} ${agentUrl}`)
    }
    // The schema's inferred output spells optionals as `T | undefined`; the
    // generated `AgentCapabilities` spells them as absent-or-present. Same
    // wire shape — the parse validated it — so the assertion only reconciles
    // the two spellings under exactOptionalPropertyTypes.
    const agent: unknown = await response.json()
    if (!isRecord(agent) || agent.agent_id !== id || !isRecord(agent.capabilities))
      throw new Error("Mismatched Agent resource")
    const native = agent.capabilities["run.b4.agui"]
    if (!isRecord(native) || native.v !== 1 || native.path !== `/agui/${encodeURIComponent(id)}`)
      throw new Error("Missing AG-UI declaration for Agent")
    return AgentCapabilitiesSchema.parse(native.capabilities) as AgentCapabilities
  }
}

/** `HttpAgent`'s config plus the run's optional response schema. */
export interface B4HttpAgentConfig extends HttpAgentConfig {
  /**
   * A JSON Schema the route's final assistant message must match. Sent on
   * every run as `forwardedProps.responseSchema`, alongside any other
   * `forwardedProps` the run carries, which B4.run binds on the root model as
   * the provider's structured output. Tool-calling turns are unaffected.
   */
  readonly responseSchema?: Readonly<Record<string, unknown>>
}

/** A previous POST was accepted. Reconcile these identifiers on the same server. */
export class B4SubmissionAcceptedError extends Error {
  readonly code = "submission_already_accepted"
  readonly status = 409
  constructor(
    readonly threadId: string,
    readonly runId: string,
    readonly receipt: Readonly<Record<string, unknown>>,
  ) {
    super("Submission already accepted. Check the existing Run before retrying.")
  }
}

function canonicalId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** Header names are case-insensitive; a caller's `accept` would otherwise be merged with ours. */
function withoutHeader(headers: Record<string, string>, name: string): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).filter(([key]) => key.toLowerCase() !== name))
}

export { type ForwardIdentityOptions, forwardIdentity } from "./forward-identity.js"
