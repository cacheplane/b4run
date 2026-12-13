import { mkdir, readFile, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"

import { afterEach, describe, expect, it } from "vitest"
import { createGeneratedApp } from "../../packages/devkit/src/testing/index.ts"
import { getTestRegistryUrl } from "../harness/local-registry.ts"
import {
  cleanupTrackedTempDirs,
  createTrackedTempDir,
  markTrackedTempDirForPreserve,
  type TrackedTempDir,
} from "../harness/packaged-app.ts"
import { registryLatestSpecifiers, writeRegistryNpmrc } from "../harness/scaffold-packaging.js"
import { allocatePort, appendDevServerTranscript, startDevServer } from "./support/dev-server.ts"

// ---------------------------------------------------------------------------
// SSE parsing helpers
// ---------------------------------------------------------------------------

interface SseEvent {
  readonly event: string
  readonly data: unknown
}

/**
 * Read an SSE response body until the stream closes, collecting all events.
 * Returns early if `stopOn` event type is encountered (still includes it in
 * the result). The response body must already be open (fetch completed).
 */
async function collectSseEvents(response: Response, stopOn?: string): Promise<SseEvent[]> {
  if (!response.body) throw new Error("Response has no body")
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const events: SseEvent[] = []
  let buffer = ""

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })

      // Process complete SSE messages (separated by blank lines)
      const messages = buffer.split("\n\n")
      // Keep the last (possibly incomplete) chunk in the buffer
      buffer = messages.pop() ?? ""

      for (const message of messages) {
        if (!message.trim()) continue
        const lines = message.split("\n")
        let eventType = "message"
        let dataLine = ""
        for (const line of lines) {
          if (line.startsWith("event: ")) {
            eventType = line.slice("event: ".length).trim()
          } else if (line.startsWith("data: ")) {
            dataLine = line.slice("data: ".length).trim()
          }
        }
        let parsedData: unknown = dataLine
        try {
          parsedData = JSON.parse(dataLine)
        } catch {
          // keep as string
        }
        events.push({ event: eventType, data: parsedData })
        if (stopOn && eventType === stopOn) {
          return events
        }
      }
    }
  } finally {
    reader.releaseLock()
  }

  return events
}

const HARNESS_RUNTIME_ARTIFACT_BASE_DIR_ENV = "B4_RUNTIME_ARTIFACT_BASE_DIR"
const tempDirs: TrackedTempDir[] = []

/**
 * Add the direct deps the agent-protocol overlays import but the base template
 * does not declare: the echo route imports @b4run/sqlite-storage and
 * @langchain/langgraph directly, and the workspace/permissions capabilities need
 * their packages. @b4run/* resolve from the registry at `latest`; the
 * @langchain/langgraph pin is load-bearing (the overlay compiles a StateGraph
 * against this major) so it is preserved verbatim.
 */
async function addAgentProtocolDependencies(appRoot: string): Promise<void> {
  const packageJsonPath = join(appRoot, "package.json")
  const pkg = JSON.parse(await readFile(packageJsonPath, "utf8")) as {
    dependencies?: Record<string, string>
  }
  pkg.dependencies = {
    ...pkg.dependencies,
    "@b4run/permissions": "latest",
    "@b4run/sqlite-storage": "latest",
    "@b4run/workspace": "latest",
    "@langchain/langgraph": "1.3.0",
  }
  await writeFile(packageJsonPath, `${JSON.stringify(pkg, null, 2)}\n`, "utf8")
}

afterEach(async () => {
  await cleanupTrackedTempDirs(tempDirs)
})

// ---------------------------------------------------------------------------
// Echo-agent overlay: a zero-LLM LangGraph StateGraph that checkpoints.
//
// The runtime owns the coordinated checkpoint store for this graph.
// ---------------------------------------------------------------------------

function echoAgentOverlaySource(): string {
  return `
import { Annotation, StateGraph } from "@langchain/langgraph";

const EchoAnnotation = Annotation.Root({
  messages: Annotation({
    reducer: (a, b) => [...(a ?? []), ...(b ?? [])],
    default: () => [],
  }),
});

const echoGraph = new StateGraph(EchoAnnotation)
  .addNode("echo", (state) => ({
    messages: state.messages,
  }))
  .addEdge("__start__", "echo")
  .addEdge("echo", "__end__")
  .compile();

export const agent = echoGraph;
`.trimStart()
}

/**
 * Builds the overlay source for a real agent route that uses the workspace +
 * permissions capabilities. It points to gpt-5-mini (cheapest model that
 * still supports tool-calling) to keep cost low in CI.
 */
function permAgentRouteSource(): string {
  return `
import { agent } from "@b4run/sdk";

export default agent({
  model: "gpt-5-mini",
  systemPrompt:
    "You are a helpful assistant. When asked to check a package version, use runBash with exactly the command the user asks for. Do not guess or fabricate output.",
});
`.trimStart()
}

/**
 * b4.config.ts overlay that enables the workspace + permissions capabilities
 * with an empty bash allow-list so every runBash call triggers a permission
 * interrupt.
 */
function permB4ConfigSource(): string {
  return `
export default {
  appDir: "src/app",
  permissions: {
    allow: { bash: [] },
    deny: {},
  },
};
`.trimStart()
}

// ---------------------------------------------------------------------------
// Permission interrupt → resume → completion (real LLM required)
// ---------------------------------------------------------------------------

describe("agent protocol permission interrupt + resume", () => {
  // Fast negative tests — no LLM needed, always run in CI.
  it("input.respond with an unknown interrupt ID returns a command error", {
    timeout: 120_000,
  }, async () => {
    const tempRoot = await createTrackedTempDir("dap-resume-neg-", tempDirs)
    const transcriptPath = join(tempRoot, "transcripts", "resume-neg.log")
    await mkdir(dirname(transcriptPath), { recursive: true })

    let appRoot: string

    try {
      const generatedApp = await createGeneratedApp({
        appName: "resume-neg",
        artifactRoot: tempRoot,
        specifiers: registryLatestSpecifiers(),
        template: "basic",
      })

      appRoot = generatedApp.appRoot
      await addAgentProtocolDependencies(appRoot)
      await writeRegistryNpmrc(appRoot, getTestRegistryUrl())

      // Write echo agent route and a workspace directory
      const routeFile = join(appRoot, "src/app/echo/index.ts")
      await mkdir(dirname(routeFile), { recursive: true })
      await writeFile(routeFile, echoAgentOverlaySource(), "utf8")
      await mkdir(join(appRoot, "workspace"), { recursive: true })

      const { spawnProcess } = await import("../../packages/devkit/src/testing/index.ts")
      const installResult = await spawnProcess({
        args: ["install"],
        command: "pnpm",
        cwd: appRoot,
        env: { NODE_NO_WARNINGS: "1" },
      })
      if (!installResult.ok) {
        throw new Error(`pnpm install failed:\n${installResult.stdout}\n${installResult.stderr}`)
      }
    } catch (error) {
      markTrackedTempDirForPreserve(tempDirs, tempRoot)
      throw error
    }

    const port = await allocatePort()
    const server = await startDevServer({ cwd: appRoot, port })
    try {
      const url = await server.waitForReady(30_000)

      // Create a thread but do NOT run an agent (so no parked interrupt)
      const createResp = await fetch(new URL("/threads", url), {
        body: JSON.stringify({}),
        headers: { "content-type": "application/json" },
        method: "POST",
      })
      expect(createResp.status).toBe(200)
      const { thread_id: tid } = (await createResp.json()) as { thread_id: string }

      // Run the echo agent once so a checkpoint exists but with no interrupt pending
      const waitResp = await fetch(new URL("/runs/wait", url), {
        body: JSON.stringify({
          agent_id: "/echo#agent",
          thread_id: tid,
          input: { messages: [{ role: "user", content: "hi" }] },
        }),
        headers: { "content-type": "application/json" },
        method: "POST",
      })
      expect(waitResp.status).toBe(200)
      expect(await waitResp.json()).toMatchObject({ run: { status: "success" } })
      const response = await fetch(new URL(`/threads/${tid}/commands`, url), {
        body: JSON.stringify({
          id: 1,
          method: "input.respond",
          params: {
            namespace: [],
            interruptId: "perm-nonexistent",
            response: { decision: "once" },
          },
        }),
        headers: { "content-type": "application/json" },
        method: "POST",
      })
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({
        type: "error",
        id: 1,
        error: "no_such_interrupt",
      })
    } finally {
      await server.stop()
      await appendDevServerTranscript(transcriptPath, server)
    }
  })

  it("input.respond on an unknown thread returns a command error", {
    timeout: 120_000,
  }, async () => {
    const tempRoot = await createTrackedTempDir("dap-resume-404-", tempDirs)
    const transcriptPath = join(tempRoot, "transcripts", "resume-404.log")
    await mkdir(dirname(transcriptPath), { recursive: true })

    let appRoot: string

    try {
      const generatedApp = await createGeneratedApp({
        appName: "resume-404",
        artifactRoot: tempRoot,
        specifiers: registryLatestSpecifiers(),
        template: "basic",
      })

      appRoot = generatedApp.appRoot
      await addAgentProtocolDependencies(appRoot)
      await writeRegistryNpmrc(appRoot, getTestRegistryUrl())

      const routeFile = join(appRoot, "src/app/echo/index.ts")
      await mkdir(dirname(routeFile), { recursive: true })
      await writeFile(routeFile, echoAgentOverlaySource(), "utf8")
      await mkdir(join(appRoot, "workspace"), { recursive: true })

      const { spawnProcess } = await import("../../packages/devkit/src/testing/index.ts")
      const installResult = await spawnProcess({
        args: ["install"],
        command: "pnpm",
        cwd: appRoot,
        env: { NODE_NO_WARNINGS: "1" },
      })
      if (!installResult.ok) {
        throw new Error(`pnpm install failed:\n${installResult.stdout}\n${installResult.stderr}`)
      }
    } catch (error) {
      markTrackedTempDirForPreserve(tempDirs, tempRoot)
      throw error
    }

    const port = await allocatePort()
    const server = await startDevServer({ cwd: appRoot, port })
    try {
      const url = await server.waitForReady(30_000)

      const response = await fetch(new URL(`/threads/${crypto.randomUUID()}/commands`, url), {
        body: JSON.stringify({
          id: 1,
          method: "input.respond",
          params: { namespace: [], interruptId: "perm-unknown", response: { decision: "once" } },
        }),
        headers: { "content-type": "application/json" },
        method: "POST",
      })
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({
        type: "error",
        id: 1,
        error: "no_such_interrupt",
      })
    } finally {
      await server.stop()
      await appendDevServerTranscript(transcriptPath, server)
    }
  })

  it.skipIf(!process.env.OPENAI_API_KEY)(
    "permission interrupt survives server restart and resumes to completion",
    { timeout: 120_000 },
    async () => {
      if (!process.env.OPENAI_API_KEY) {
        // Guard: vitest's skipIf should handle this, but just in case
        return
      }

      const tempRoot = await createTrackedTempDir("dap-perm-", tempDirs)
      const artifactBaseDir = process.env[HARNESS_RUNTIME_ARTIFACT_BASE_DIR_ENV] ?? tempRoot
      const transcriptPath = join(artifactBaseDir, "transcripts", "ap-perm.log")
      await mkdir(dirname(transcriptPath), { recursive: true })

      let appRoot: string

      try {
        const generatedApp = await createGeneratedApp({
          appName: "ap-perm",
          artifactRoot: artifactBaseDir,
          specifiers: registryLatestSpecifiers(),
          template: "basic",
        })

        appRoot = generatedApp.appRoot

        await addAgentProtocolDependencies(appRoot)
        await writeRegistryNpmrc(appRoot, getTestRegistryUrl())

        // Write the perm-agent route overlay at src/app/perm-agent/index.ts
        const routeFile = join(appRoot, "src/app/perm-agent/index.ts")
        await mkdir(dirname(routeFile), { recursive: true })
        await writeFile(routeFile, permAgentRouteSource(), "utf8")

        // Write b4.config.ts with empty bash allow-list → every runBash triggers interrupt
        const b4ConfigFile = join(appRoot, "b4.config.ts")
        await writeFile(b4ConfigFile, permB4ConfigSource(), "utf8")

        // Create a workspace directory so the workspace capability activates
        await mkdir(join(appRoot, "workspace"), { recursive: true })
        await writeFile(
          join(appRoot, "workspace", "AGENTS.md"),
          "# Workspace\nThis is the test workspace.\n",
          "utf8",
        )

        const { spawnProcess } = await import("../../packages/devkit/src/testing/index.ts")
        const installResult = await spawnProcess({
          args: ["install"],
          command: "pnpm",
          cwd: appRoot,
          env: { NODE_NO_WARNINGS: "1" },
        })
        if (!installResult.ok) {
          throw new Error(`pnpm install failed:\n${installResult.stdout}\n${installResult.stderr}`)
        }
      } catch (error) {
        markTrackedTempDirForPreserve(tempDirs, tempRoot)
        throw error
      }

      // -----------------------------------------------------------------------
      // Step 1: Start server A, POST /threads, POST /runs/stream, read SSE
      // until interrupt fires, then kill the server.
      // -----------------------------------------------------------------------
      const routeKey = "/perm-agent#agent"
      const threadId = crypto.randomUUID()
      const userMessage = "Run the bash command: npm view react version"

      const port1 = await allocatePort()
      const server1 = await startDevServer({
        cwd: appRoot,
        port: port1,
        env: { OPENAI_API_KEY: process.env.OPENAI_API_KEY },
      })

      let capturedInterruptId: string
      let responseInput: { decision: "once"; grant?: string }

      try {
        const url1 = await server1.waitForReady(30_000)

        // Create thread
        const createResp = await fetch(new URL("/threads", url1), {
          body: JSON.stringify({ thread_id: threadId }),
          headers: { "content-type": "application/json" },
          method: "POST",
        })
        expect(createResp.status).toBe(200)

        // Start the streaming run
        const streamResp = await fetch(new URL("/runs/stream", url1), {
          body: JSON.stringify({
            thread_id: threadId,
            agent_id: routeKey,
            input: { messages: [{ role: "user", content: userMessage }] },
          }),
          headers: { "content-type": "application/json" },
          method: "POST",
        })
        expect(
          streamResp.status,
          `runs/stream failed: ${streamResp.status} ${await streamResp.clone().text()}`,
        ).toBe(200)
        expect(streamResp.headers.get("content-type")).toContain("text/event-stream")

        // Collect SSE events until we see an interrupt or done
        const events = await collectSseEvents(streamResp)

        expect(events.at(-1)).toMatchObject({
          event: "end",
          data: { run: { status: "interrupted", metadata: { b4: { reason: "permission" } } } },
        })
        const current = await fetch(new URL(`/threads/${threadId}`, url1))
        expect(current.status).toBe(200)
        const thread = (await current.json()) as {
          metadata: {
            b4: {
              pending: Array<{
                data: {
                  interruptId: string
                  payload: { request: { kind: string; detail: Record<string, unknown> } }
                  b4: { grant?: string }
                }
              }>
            }
          }
        }
        expect(thread.metadata.b4.pending).toHaveLength(1)
        const interrupt = thread.metadata.b4.pending[0]!.data
        expect(interrupt.interruptId.startsWith("perm-")).toBe(true)
        expect(interrupt.payload.request.kind).toBe("command")
        const detail = interrupt.payload.request.detail
        const command = detail?.command
        expect(typeof command).toBe("string")
        expect(String(command).toLowerCase()).toContain("npm")
        expect(typeof detail?.suggestedPattern).toBe("string")

        capturedInterruptId = interrupt.interruptId
        responseInput = {
          decision: "once",
          ...(interrupt.b4.grant ? { grant: interrupt.b4.grant } : {}),
        }
      } finally {
        await server1.stop()
        await appendDevServerTranscript(transcriptPath, server1)
      }

      // -----------------------------------------------------------------------
      // Step 2: Restart on a new port (same appRoot → same .b4/ SQLite).
      // In-memory parking is gone; SQLite checkpoint is the source of truth.
      // -----------------------------------------------------------------------
      const port2 = await allocatePort()
      const server2 = await startDevServer({
        cwd: appRoot,
        port: port2,
        env: { OPENAI_API_KEY: process.env.OPENAI_API_KEY },
      })

      try {
        const url2 = await server2.waitForReady(30_000)

        const parked = await fetch(new URL(`/threads/${threadId}`, url2))
        expect(await parked.json()).toMatchObject({
          metadata: { b4: { pending: [{ data: { interruptId: capturedInterruptId } }] } },
        })
        const resumeResp = await fetch(new URL("/runs/stream", url2), {
          body: JSON.stringify({
            thread_id: threadId,
            agent_id: routeKey,
            input: responseInput,
          }),
          headers: { "content-type": "application/json" },
          method: "POST",
        })
        expect(
          resumeResp.status,
          `resume failed: ${resumeResp.status} ${await resumeResp.clone().text()}`,
        ).toBe(200)
        expect(resumeResp.headers.get("content-type")).toContain("text/event-stream")

        // Collect all SSE events from the resume stream
        const resumeEvents = await collectSseEvents(resumeResp)

        // Summarise for the test report
        expect(resumeEvents.filter((event) => event.event === "end")).toHaveLength(1)
        expect(resumeEvents.at(-1)).toMatchObject({
          event: "end",
          data: { run: { status: "success" } },
        })
        expect(JSON.stringify(resumeEvents)).not.toContain("ToolNode only accepts")
        const result = resumeEvents.at(-1)?.data as { messages: { role: string }[] }
        expect(result.messages.some((message) => message.role === "tool")).toBe(true)

        const stateResp = await fetch(new URL(`/threads/${threadId}`, url2))
        expect(stateResp.status).toBe(200)
        const state = (await stateResp.json()) as { messages: { role: string }[] }
        expect(state.messages.some((message) => message.role === "tool")).toBe(true)
      } finally {
        await server2.stop()
        await appendDevServerTranscript(transcriptPath, server2)
      }
    },
  )
})

describe("agent protocol state persistence", () => {
  it("state survives server kill + restart on a new port", { timeout: 300_000 }, async () => {
    // ------------------------------------------------------------------
    // 1. Scaffold the echo-agent app from the test registry
    // ------------------------------------------------------------------
    const tempRoot = await createTrackedTempDir("dap-", tempDirs)
    const artifactBaseDir = process.env[HARNESS_RUNTIME_ARTIFACT_BASE_DIR_ENV] ?? tempRoot
    const transcriptPath = join(artifactBaseDir, "transcripts", "ap-persist.log")
    await mkdir(dirname(transcriptPath), { recursive: true })

    let appRoot: string

    try {
      const generatedApp = await createGeneratedApp({
        appName: "ap-persist",
        artifactRoot: artifactBaseDir,
        specifiers: registryLatestSpecifiers(),
        template: "basic",
      })

      appRoot = generatedApp.appRoot

      // Install @b4run/* + @langchain/langgraph from the registry, mirroring a
      // real user (see run-runtime-contract.test.ts).
      await addAgentProtocolDependencies(appRoot)
      await writeRegistryNpmrc(appRoot, getTestRegistryUrl())

      // Write the echo-agent route overlay
      const routeFile = join(appRoot, "src/app/echo/index.ts")
      await mkdir(dirname(routeFile), { recursive: true })
      await writeFile(routeFile, echoAgentOverlaySource(), "utf8")

      // Install
      const { spawnProcess } = await import("../../packages/devkit/src/testing/index.ts")
      const installResult = await spawnProcess({
        args: ["install"],
        command: "pnpm",
        cwd: appRoot,
        env: { NODE_NO_WARNINGS: "1" },
      })
      if (!installResult.ok) {
        throw new Error(`pnpm install failed:\n${installResult.stdout}\n${installResult.stderr}`)
      }
    } catch (error) {
      markTrackedTempDirForPreserve(tempDirs, tempRoot)
      throw error
    }

    // ------------------------------------------------------------------
    // 2. First server start — create thread, run it, capture state
    // ------------------------------------------------------------------
    const threadId = crypto.randomUUID()
    const routeKey = "/echo#agent"
    const input = { messages: [{ role: "user", content: "hello from persistence test" }] }

    const port1 = await allocatePort()
    const server1 = await startDevServer({ cwd: appRoot, port: port1 })

    let stateBefore: Record<string, unknown>
    try {
      const url1 = await server1.waitForReady(30_000)

      // Create the thread
      const createThreadResp = await fetch(new URL("/threads", url1), {
        body: JSON.stringify({ thread_id: threadId }),
        headers: { "content-type": "application/json" },
        method: "POST",
      })
      expect(createThreadResp.status).toBe(200)
      expect(await createThreadResp.json()).toMatchObject({ thread_id: threadId })

      const runsWaitResp = await fetch(new URL("/runs/wait", url1), {
        body: JSON.stringify({ input, agent_id: routeKey, thread_id: threadId }),
        headers: { "content-type": "application/json" },
        method: "POST",
      })
      expect(
        runsWaitResp.status,
        `runs/wait failed with ${runsWaitResp.status}: ${await runsWaitResp.clone().text()}`,
      ).toBe(200)

      // Fetch the state from the first server
      const stateResp1 = await fetch(new URL(`/threads/${threadId}`, url1))
      expect(
        stateResp1.status,
        `GET Thread failed with ${stateResp1.status} on first server: ${await stateResp1.clone().text()}`,
      ).toBe(200)
      stateBefore = (await stateResp1.json()) as Record<string, unknown>

      // Sanity-check: the checkpoint has messages
      const messages = stateBefore.messages
      expect(Array.isArray(messages)).toBe(true)
      expect(((messages ?? []) as unknown[]).length).toBeGreaterThan(0)
    } finally {
      await server1.stop()
      await appendDevServerTranscript(transcriptPath, server1)
    }

    // ------------------------------------------------------------------
    // 3. Restart on a new port (same appRoot → same .b4 directory)
    // ------------------------------------------------------------------
    const port2 = await allocatePort()
    const server2 = await startDevServer({ cwd: appRoot, port: port2 })

    try {
      const url2 = await server2.waitForReady(30_000)

      // Re-fetch state from the second server
      const stateResp2 = await fetch(new URL(`/threads/${threadId}`, url2))
      expect(
        stateResp2.status,
        `GET Thread failed with ${stateResp2.status} on second server: ${await stateResp2.clone().text()}`,
      ).toBe(200)
      const stateAfter = (await stateResp2.json()) as Record<string, unknown>

      // ------------------------------------------------------------------
      // 4. Assert state matches across restart
      // ------------------------------------------------------------------
      expect(stateAfter.thread_id).toBe(threadId)
      expect(stateAfter.messages).toEqual(stateBefore.messages)
      expect(stateAfter.values).toEqual(stateBefore.values)
    } finally {
      await server2.stop()
      await appendDevServerTranscript(transcriptPath, server2)
    }
  })
})
